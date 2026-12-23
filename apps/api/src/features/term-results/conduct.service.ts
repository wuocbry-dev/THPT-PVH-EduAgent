import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { RANKING_NOTE, type ConductRowDto, type ConductSaveResultDto, type ConductSheetDto, type ResultLevel, type ScoreView } from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { placementsAt, studyingAt } from '../academic/enrollment.js';
import { closedYearMessage, closedYearName } from '../academic/school-year-guard.js';
import { HOMEROOM_TEACHER_SELECT, homeroomProblemText, type HomeroomFacts } from '../academic/homeroom.js';
import { scoreAccess } from '../scores/score-access.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ScoreCalendarService } from '../scores/score-calendar.service.js';
import { ScoreViewsService } from '../scores/score-views.service.js';
import { byVietnameseName, ScoresService } from '../scores/scores.service.js';
import type { ReopenConductInput, SaveConductInput } from './dto/term-results.dto.js';
import { TermResultsService } from './term-results.service.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { className, type ClassNameParts } from '../academic/class-name.js';

const NOT_HOMEROOM = 'Chỉ giáo viên chủ nhiệm của lớp mới đánh giá rèn luyện';

interface ConductAccess {
  cls: ClassNameParts & { id: bigint; schoolYearId: bigint; homeroomTeacherId: bigint | null } & Required<Pick<HomeroomFacts, 'homeroomTeacher'>>;
  semester: { id: bigint; number: number; endDate: Date; schoolYear: { name: string } };
  view: ScoreView;
  homeroom: boolean;
  deadline: Date | null;
  semesterLocked: boolean;
  reopen: { until: Date; reason: string } | null;
  yearClosed: string | null; // năm học đã kết thúc: chỉ xem (bước 35)
  canEdit: boolean;
}

// Rèn luyện theo học kỳ (bước 34): chỉ giáo viên chủ nhiệm của lớp (isHomeroomOf) đánh giá, kèm tổng số buổi nghỉ; sửa được tới
// hạn chung cuối kỳ và trước khi khoá sổ, sau đó chỉ khi BGH mở lại cho lớp (có lý do, có hạn, có audit). BGH (score:read:all)
// xem toàn trường. ADMIN không có quyền. Mọi thay đổi ghi conduct_history (chỉ thêm); audit chỉ ghi lớp, kỳ, số lượng.
@Injectable()
export class ConductService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly calendar: ScoreCalendarService,
    private readonly scores: ScoresService,
    private readonly views: ScoreViewsService,
    private readonly terms: TermResultsService,
  ) {}

  async sheet(actor: AuthUser, classId: string, semesterId: string): Promise<ConductSheetDto> {
    const access = await this.access(actor, classId, semesterId);
    await this.views.limitReadsFor(actor);
    return this.build(actor, access);
  }

  async save(actor: AuthUser, classId: string, input: SaveConductInput, ip?: string): Promise<ConductSaveResultDto> {
    assertPermission(actor, 'score:enter');
    const access = await this.access(actor, classId, input.semesterId);
    if (!access.homeroom) throw new ForbiddenException(NOT_HOMEROOM);
    if (access.yearClosed) throw new ConflictException(closedYearMessage(access.yearClosed));
    if (!access.canEdit) {
      throw new ConflictException(
        access.semesterLocked
          ? `${semesterName(access.semester)} đã khoá sổ; cần Ban giám hiệu mở lại để sửa rèn luyện`
          : `Đã quá hạn đánh giá rèn luyện ${semesterName(access.semester)}; cần Ban giám hiệu mở lại để sửa`,
      );
    }
    await this.scores.limitWrites(actor);

    const roster = new Map((await this.roster(access)).map((s) => [s.id.toString(), s]));
    const seen = new Set<string>();
    for (const e of input.entries) {
      const st = roster.get(e.studentId);
      if (!st) throw new BadRequestException('Có học sinh không thuộc lớp trong học kỳ này');
      if (seen.has(e.studentId)) throw new BadRequestException(`Học sinh ${st.code} xuất hiện hai lần`);
      seen.add(e.studentId);
    }
    const source = access.reopen ? 'REOPEN' : 'GRID';
    const result = { created: 0, updated: 0, deleted: 0, unchanged: 0 };
    const changed: bigint[] = [];
    try {
      await this.prisma.$transaction(async (tx) => {
        const existing = new Map(
          (
            await tx.conductRating.findMany({
              where: { semesterId: access.semester.id, studentId: { in: input.entries.map((e) => BigInt(e.studentId)) } },
            })
          ).map((r) => [r.studentId.toString(), r]),
        );
        for (const e of input.entries) {
          const sid = BigInt(e.studentId);
          const current = existing.get(e.studentId) ?? null;
          const comment = e.comment?.trim() || null;
          const next = e.level ? { level: e.level as ResultLevel, comment, absencesExcused: e.absencesExcused, absencesUnexcused: e.absencesUnexcused } : null;
          const same =
            (!current && !next) ||
            (!!current &&
              !!next &&
              current.level === next.level &&
              (current.comment ?? null) === next.comment &&
              current.absencesExcused === next.absencesExcused &&
              current.absencesUnexcused === next.absencesUnexcused);
          if (same) {
            result.unchanged++;
            continue;
          }
          let action: 'CREATE' | 'UPDATE' | 'DELETE';
          if (!next) {
            await tx.conductRating.delete({ where: { studentId_semesterId: { studentId: sid, semesterId: access.semester.id } } });
            action = 'DELETE';
            result.deleted++;
          } else if (!current) {
            await tx.conductRating.create({
              data: { ...next, studentId: sid, semesterId: access.semester.id, classId: access.cls.id, ratedBy: BigInt(actor.id) },
            });
            action = 'CREATE';
            result.created++;
          } else {
            await tx.conductRating.update({ where: { studentId_semesterId: { studentId: sid, semesterId: access.semester.id } }, data: { ...next, classId: access.cls.id, ratedBy: BigInt(actor.id) } });
            action = 'UPDATE';
            result.updated++;
          }
          await tx.conductHistory.create({
            data: {
              studentId: sid,
              semesterId: access.semester.id,
              classId: access.cls.id,
              action,
              oldLevel: current?.level ?? null,
              newLevel: next?.level ?? null,
              oldAbsencesExcused: current?.absencesExcused ?? null,
              newAbsencesExcused: next?.absencesExcused ?? null,
              oldAbsencesUnexcused: current?.absencesUnexcused ?? null,
              newAbsencesUnexcused: next?.absencesUnexcused ?? null,
              comment: next?.comment ?? null,
              source,
              changedBy: BigInt(actor.id),
            },
          });
          changed.push(sid);
        }
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Rèn luyện vừa được lưu ở nơi khác, hãy tải lại bảng');
      throw err;
    }
    // Sửa trong thời gian BGH mở lại sau khi đã chốt tổng kết: cập nhật bản chụp (học kỳ và cả năm).
    const refreshed = changed.length ? await this.terms.refresh(changed, access.semester.id, 'CONDUCT', actor.id, access.reopen?.reason ?? null) : 0;
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'conduct.save',
      targetType: 'class',
      targetId: access.cls.id.toString(),
      params: { class: className(access.cls), semester: semesterName(access.semester), ...result, refreshed },
      ok: true,
      ip,
    });
    return { ...result, sheet: await this.build(actor, access) };
  }

  // BGH mở lại việc sửa rèn luyện của một lớp (sau hạn hoặc sau khoá sổ), có lý do và thời hạn.
  async reopen(actor: AuthUser, classId: string, input: ReopenConductInput, ip?: string): Promise<ConductSheetDto> {
    assertPermission(actor, 'assessment:manage');
    const access = await this.access(actor, classId, input.semesterId);
    if (access.yearClosed) throw new ConflictException(closedYearMessage(access.yearClosed));
    const until = new Date(Date.now() + input.days * 24 * 60 * 60 * 1000);
    await this.prisma.editReopen.create({
      data: { kind: 'CONDUCT', classId: access.cls.id, semesterId: access.semester.id, reason: input.reason, until, openedBy: BigInt(actor.id) },
    });
    if (access.cls.homeroomTeacherId) {
      await this.notifications.notify(
        [
          {
            userId: access.cls.homeroomTeacherId,
            title: `Ban giám hiệu mở lại đánh giá rèn luyện lớp ${className(access.cls)}`,
            body: `${semesterName(access.semester)}: thầy/cô sửa được rèn luyện trong ${input.days} ngày. Lý do: ${input.reason}`,
          },
        ],
        'web',
      );
    }
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'conduct.reopen',
      targetType: 'class',
      targetId: access.cls.id.toString(),
      params: { class: className(access.cls), semester: semesterName(access.semester), days: input.days, reason: input.reason },
      ok: true,
      ip,
    });
    return this.build(actor, await this.access(actor, classId, input.semesterId));
  }

  // ───────────── Nội bộ ─────────────

  private async access(actor: AuthUser, classId: string, semesterId: string): Promise<ConductAccess> {
    if (!can(actor, 'score:enter') && !can(actor, 'score:read:all')) assertPermission(actor, 'score:read:all');
    const reader = can(actor, 'score:read:all');
    const [cls, semester] = await Promise.all([
      this.prisma.schoolClass.findUnique({ where: { id: parseId(classId) }, include: { grade: true, homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT } } }),
      this.prisma.semester.findUnique({ where: { id: parseId(semesterId) }, include: { schoolYear: true } }),
    ]);
    if (!cls) {
      if (reader) throw new NotFoundException('Lớp không tồn tại');
      throw new ForbiddenException(NOT_HOMEROOM);
    }
    // Bước 53: qua scoreAccess (chủ nhiệm lớp → HOMEROOM, được sửa; BGH → PRINCIPAL, chỉ xem).
    const homeroom =
      (
        await scoreAccess(
          this.prisma,
          actor,
          { kind: 'class', classId: cls.id, schoolYearId: cls.schoolYearId },
          { views: ['HOMEROOM', 'PRINCIPAL'], message: NOT_HOMEROOM },
        )
      ).view === 'HOMEROOM';
    if (!semester || semester.schoolYearId !== cls.schoolYearId) throw new BadRequestException('Học kỳ không thuộc năm học của lớp');

    const gate = (await this.calendar.gates([semester.id])).get(semester.id.toString());
    const deadline = gate?.deadlines.get('CUOI_KY') ?? null;
    const semesterLocked = !!gate?.locked;
    const reopenRow = await this.prisma.editReopen.findFirst({
      where: { kind: 'CONDUCT', classId: cls.id, semesterId: semester.id, until: { gt: new Date() } },
      orderBy: { until: 'desc' },
    });
    const reopen = reopenRow ? { until: reopenRow.until, reason: reopenRow.reason } : null;
    const open = !semesterLocked && (!deadline || deadline.getTime() > Date.now());
    const yearClosed = await closedYearName(this.prisma, cls.schoolYearId);
    return {
      cls,
      semester,
      view: homeroom ? 'HOMEROOM' : 'PRINCIPAL',
      homeroom,
      deadline,
      semesterLocked,
      reopen,
      yearClosed,
      canEdit: homeroom && !yearClosed && (open || !!reopen),
    };
  }

  // Học sinh của lớp lúc cuối học kỳ, còn học tới ngày đó (cùng quy ước với tổng kết).
  private async roster(access: ConductAccess) {
    const placed = [...(await placementsAt(this.prisma, access.cls.schoolYearId, access.semester.endDate)).values()].filter(
      (p) => p.classId === access.cls.id && studyingAt(p, access.semester.endDate),
    );
    if (placed.length === 0) return [];
    const users = await this.prisma.user.findMany({
      where: { id: { in: placed.map((p) => p.studentId) } },
      select: { id: true, fullName: true, studentProfile: { select: { studentCode: true } } },
    });
    return users
      .map((u) => ({ id: u.id, code: u.studentProfile?.studentCode ?? '', fullName: u.fullName }))
      .sort((a, b) => byVietnameseName(a.fullName, b.fullName));
  }

  private async build(actor: AuthUser, access: ConductAccess): Promise<ConductSheetDto> {
    const roster = await this.roster(access);
    const ratings = roster.length
      ? await this.prisma.conductRating.findMany({
          where: { semesterId: access.semester.id, studentId: { in: roster.map((s) => s.id) } },
          include: { rater: { select: { fullName: true } } },
        })
      : [];
    const ratingOf = new Map(ratings.map((r) => [r.studentId.toString(), r]));
    const rows: ConductRowDto[] = roster.map((s) => {
      const r = ratingOf.get(s.id.toString());
      return {
        studentId: s.id.toString(),
        studentCode: s.code,
        fullName: s.fullName,
        level: r?.level ?? null,
        comment: r?.comment ?? null,
        absencesExcused: r?.absencesExcused ?? null,
        absencesUnexcused: r?.absencesUnexcused ?? null,
        updatedAt: r?.updatedAt.toISOString() ?? null,
        ratedByName: r?.rater.fullName ?? null,
      };
    });
    return {
      classId: access.cls.id.toString(),
      className: className(access.cls),
      schoolYearName: access.semester.schoolYear.name,
      semesterId: access.semester.id.toString(),
      semesterName: semesterName(access.semester),
      view: access.view,
      deadline: access.deadline?.toISOString() ?? null,
      semesterLocked: access.semesterLocked,
      reopenedUntil: access.reopen?.until.toISOString() ?? null,
      reopenReason: access.reopen?.reason ?? null,
      canEdit: access.canEdit,
      canReopen: can(actor, 'assessment:manage'),
      finalized: await this.terms.isFinalized(access.cls.id, access.semester.id),
      homeroomProblemText: homeroomProblemText(access.cls),
      rows,
      note: RANKING_NOTE,
    };
  }
}
