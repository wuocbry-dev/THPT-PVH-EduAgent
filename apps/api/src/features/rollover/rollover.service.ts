import { BadRequestException, ConflictException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import {
  MAX_GRADE_LEVEL,
  ROLLOVER_CHECK_NAMES,
  ROLLOVER_HARD_CHECKS,
  lowElectives,
  nextClassName,
  rolloverGroup,
  shiftIsoDay,
  suggestYearName,
  type RolloverCheckDto,
  type RolloverCheckItemDto,
  type RolloverCheckKey,
  type RolloverDraftDto,
  type RolloverDraftStudentDto,
  type RolloverElectiveDto,
  type RolloverPendingDto,
  type RolloverPreviewDto,
  type RolloverStatusDto,
  type YearOutcome,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { HOMEROOM_TEACHER_SELECT, homeroomProblem, homeroomProblemText } from '../academic/homeroom.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { vnToday } from '../timetable/timetable-dates.js';
import type { RolloverPlace, RolloverPlan } from './dto/rollover.dto.js';
import {
  checkPlan,
  defaultTarget,
  draftClasses,
  graduateLeftAt,
  graduateLockDue,
  suggestAssignments,
  suggestOverrides,
  undoBlockers,
  UNDO_WINDOW_MS,
  type OldClass,
  type PlanFacts,
  type PlanStudentFact,
} from './rollover-rules.js';
import { ensureCombination } from '../academic/catalog.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, CLASS_ORDER, className, classNameOf, classSection } from '../academic/class-name.js';
import { adjustmentClasses } from '../scores/adjustment-class.js';
import { loadTermSnapshots } from '../term-results/term-snapshots.js';
import { contentItems, idsOf, items, summaryOf, type RolloverItem, type YearContent } from './rollover-items.js';

// Một lần chuyển kèm các bản ghi nó tạo ra (rollover_items).
const ROLLOVER_INCLUDE = { fromYear: true, toYear: true, items: { select: { itemType: true, itemId: true } } } satisfies Prisma.YearRolloverInclude;
type RolloverRow = Prisma.YearRolloverGetPayload<{ include: typeof ROLLOVER_INCLUDE }>;

interface FromYear {
  id: bigint;
  name: string;
  startDate: Date;
  endDate: Date;
}

interface Facts {
  year: FromYear;
  classes: OldClass[];
  students: (PlanStudentFact & { outcome: YearOutcome | null; electives: RolloverElectiveDto[] })[];
  teachers: Map<string, { name: string; locked: boolean; inactive: boolean }>;
  electiveBelow: number;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (s: string) => new Date(`${s}T00:00:00.000Z`);
const NOT_CURRENT = 'Chưa có năm học hiện hành';

// Kết thúc năm học và chuyển sang năm mới (bước 35). Trình hướng dẫn chỉ BGH chạy được (academic:manage + score:read:all,
// vì bước xếp học sinh dùng kết quả cuối năm); ADMIN chỉ xem trạng thái lần chuyển. Mọi bước chỉ xem trước; ghi một lần
// trong một transaction ở `run`. Hoàn tác trong 24 giờ khi năm mới chưa có dữ liệu mới. Audit chỉ ghi số lượng.
@Injectable()
export class RolloverService {
  private readonly logger = new Logger(RolloverService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
  ) {}

  // ───────────── Trạng thái (BGH và ADMIN) ─────────────

  async status(actor: AuthUser): Promise<RolloverStatusDto> {
    assertPermission(actor, 'academic:manage');
    const canRun = this.canRun(actor);
    const [current, latest] = await Promise.all([
      this.prisma.schoolYear.findFirst({ where: { isCurrent: true } }),
      this.prisma.yearRollover.findFirst({
        orderBy: { id: 'desc' },
        include: { ...ROLLOVER_INCLUDE, actor: { select: { fullName: true } } },
      }),
    ]);
    let latestDto: RolloverStatusDto['latest'] = null;
    if (latest) {
      const blockers = canRun ? await this.undoBlockersOf(latest) : ['Chỉ Ban giám hiệu hoàn tác được'];
      latestDto = {
        id: latest.id.toString(),
        fromYearName: latest.fromYear.name,
        toYearName: await this.toYearName(latest),
        performedAt: latest.performedAt.toISOString(),
        performedByName: latest.actor?.fullName ?? null,
        undoneAt: latest.undoneAt?.toISOString() ?? null,
        summary: canRun ? summaryOf(latest.items) : null,
        undoUntil: new Date(latest.performedAt.getTime() + UNDO_WINDOW_MS).toISOString(),
        canUndo: canRun && blockers.length === 0,
        undoBlockers: canRun ? blockers : [],
      };
    }
    return {
      currentYear: current ? { id: current.id.toString(), name: current.name } : null,
      latest: latestDto,
      pendingCount: canRun ? (await this.pendingRows()).students.length : null,
      canRun,
    };
  }

  // ───────────── Bước 1: kiểm tra năm cũ ─────────────

  async check(actor: AuthUser): Promise<RolloverCheckDto> {
    this.assertCanRun(actor);
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true } });
    if (!year) return { fromYear: null, items: [], alreadyRolled: false };
    return this.checkOf(year);
  }

  // ───────────── Gợi ý ban đầu cho các bước 2–5 ─────────────

  async draft(actor: AuthUser): Promise<RolloverDraftDto> {
    this.assertCanRun(actor);
    const year = await this.currentYearOrThrow();
    const [check, facts, semesters, oldAssignments, gradeQuotas, overrides, subjects] = await Promise.all([
      this.checkOf(year),
      this.facts(year),
      this.prisma.semester.findMany({ where: { schoolYearId: year.id }, orderBy: { number: 'asc' } }),
      this.prisma.teachingAssignment.findMany({
        where: { class: { schoolYearId: year.id } },
        include: { class: { include: { grade: true } }, subject: true, teacher: { select: { user: { select: { fullName: true, status: true } } } }, semester: true },
      }),
      this.prisma.subjectPeriodQuota.findMany({ where: { schoolYearId: year.id }, include: { grade: true } }),
      this.prisma.classPeriodQuota.findMany({ where: { class: { schoolYearId: year.id } }, include: { class: { include: { grade: true } }, subject: true } }),
      this.prisma.subject.findMany({ select: { id: true, name: true } }),
    ]);
    const classes = draftClasses(facts.classes);
    const levelOf = new Map(facts.classes.map((c) => [c.id, c.gradeLevel]));
    const quota = new Map(gradeQuotas.map((q) => [`${q.grade.level}|${q.subjectId}`, q.periodsPerWeek]));
    const { suggestions, skipped } = suggestAssignments(
      oldAssignments.map((a) => ({
        classId: a.classId.toString(),
        className: className(a.class),
        subjectId: a.subjectId.toString(),
        subjectName: a.subject.name,
        teacherId: a.teacherId.toString(),
        teacherName: a.teacher.user.fullName,
        teacherLocked: a.teacher.user.status === 'LOCKED',
        semesterNumber: a.semester?.number ?? null,
        periodsPerWeek: a.periodsPerWeek,
      })),
      classes,
      (level, subjectId) => quota.get(`${level}|${subjectId}`) ?? null,
      (id) => levelOf.get(id),
    );
    const subjectName = new Map(subjects.map((s) => [s.id.toString(), s.name]));
    const students: RolloverDraftStudentDto[] = facts.students.map((s) => ({
      studentId: s.studentId,
      studentCode: s.studentCode,
      fullName: s.fullName,
      fromClassId: s.fromClassId,
      fromClassName: s.fromClassName,
      gradeLevel: s.gradeLevel,
      status: s.status,
      outcome: s.outcome,
      group: s.group,
      suggestedClassKey: defaultTarget(s, classes),
      electives: s.electives,
      lowElectives: lowElectives(s.electives, facts.electiveBelow),
    }));
    const start = day(year.startDate);
    const end = day(year.endDate);
    return {
      check,
      year: {
        name: suggestYearName(year.name),
        startDate: shiftIsoDay(start, 1),
        endDate: shiftIsoDay(end, 1),
        semesters: semesters.map((s) => ({ number: s.number, name: semesterName(s), startDate: shiftIsoDay(day(s.startDate), 1), endDate: shiftIsoDay(day(s.endDate), 1) })),
      },
      classes,
      students,
      electiveBelow: facts.electiveBelow,
      gradeQuotas: gradeQuotas.length,
      overrides: suggestOverrides(
        overrides.map((o) => ({
          fromClassId: o.classId.toString(),
          fromClassName: className(o.class),
          subjectId: o.subjectId.toString(),
          subjectName: subjectName.get(o.subjectId.toString()) ?? o.subject.name,
          periodsPerWeek: o.periodsPerWeek,
        })),
        classes,
        (id) => levelOf.get(id),
      ),
      assignments: suggestions,
      skippedAssignments: skipped,
      teachers: [...facts.teachers.entries()].map(([id, t]) => ({ id, name: t.name, locked: t.locked, inactive: t.inactive })).sort((a, b) => a.name.localeCompare(b.name, 'vi')),
    };
  }

  // ───────────── Xem trước (mọi bước) ─────────────

  async preview(actor: AuthUser, plan: RolloverPlan): Promise<RolloverPreviewDto> {
    this.assertCanRun(actor);
    const year = await this.currentYearOrThrow();
    const { errors, warnings, summary, classes } = await this.validate(year, plan);
    return { ok: errors.length === 0, errors, warnings, summary, classes };
  }

  // ───────────── Bước 6: chuyển năm học (một transaction) ─────────────

  async run(actor: AuthUser, plan: RolloverPlan, ip?: string): Promise<RolloverStatusDto> {
    this.assertCanRun(actor);
    const from = await this.currentYearOrThrow();
    const { errors, summary, groups, check } = await this.validate(from, plan);
    if (errors.length > 0) throw new BadRequestException(errors.slice(0, 5).join('; '));

    const today = vnToday();
    const leftAt = dateOf(graduateLeftAt(today, day(from.endDate)));
    const sem = (n: number) => plan.year.semesters.find((s) => s.number === n)!;
    const notices: { userId: bigint; title: string; body: string }[] = [];
    let createdId: bigint;
    try {
      createdId = await this.prisma.$transaction(
        async (tx) => {
          const year = await tx.schoolYear.create({
            data: { name: plan.year.name, startDate: dateOf(plan.year.startDate), endDate: dateOf(plan.year.endDate), isCurrent: false },
          });
          const semesters = await Promise.all(
            [1, 2].map((n) =>
              tx.semester.create({
                data: { schoolYearId: year.id, number: n, startDate: dateOf(sem(n).startDate), endDate: dateOf(sem(n).endDate) },
              }),
            ),
          );
          const semesterOf = new Map(semesters.map((s) => [s.number, s.id]));
          const grades = new Map((await tx.grade.findMany()).map((g) => [g.level, g.id]));

          const classId = new Map<string, bigint>();
          for (const c of plan.classes) {
            const row = await tx.schoolClass.create({
              data: {
                section: classSection(c.name, c.gradeLevel),
                gradeId: grades.get(c.gradeLevel)!,
                schoolYearId: year.id,
                combinationId: await ensureCombination(tx, c.subjectCombo),
                sessions: c.sessions,
                homeroomTeacherId: c.homeroomTeacherId ? BigInt(c.homeroomTeacherId) : null,
              },
            });
            classId.set(c.key, row.id);
          }

          const toClass = plan.students.filter((s) => s.action === 'CLASS');
          await tx.classEnrollment.createMany({
            data: toClass.map((s) => ({ studentId: BigInt(s.studentId), classId: classId.get(s.classKey!)!, note: s.note?.trim() || null })),
          });
          const graduates = plan.students.filter((s) => s.action === 'GRADUATE').map((s) => BigInt(s.studentId));
          const graduatedRows = await tx.classEnrollment.findMany({
            where: { class: { schoolYearId: from.id }, studentId: { in: graduates }, status: 'STUDYING' },
            select: { id: true, studentId: true },
          });
          await tx.classEnrollment.updateMany({
            where: { id: { in: graduatedRows.map((g) => g.id) } },
            data: { status: 'GRADUATED', leftAt, note: `Ra trường sau năm học ${from.name}` },
          });

          if (plan.copyGradeQuotas) {
            const old = await tx.subjectPeriodQuota.findMany({ where: { schoolYearId: from.id } });
            await tx.subjectPeriodQuota.createMany({
              data: old.map((q) => ({ schoolYearId: year.id, gradeId: q.gradeId, subjectId: q.subjectId, periodsPerWeek: q.periodsPerWeek })),
            });
          }
          await tx.classPeriodQuota.createMany({
            data: plan.overrides.map((o) => ({ classId: classId.get(o.toClassKey)!, subjectId: BigInt(o.subjectId), periodsPerWeek: o.periodsPerWeek })),
          });
          await tx.teachingAssignment.createMany({
            data: plan.assignments.map((a) => ({
              semesterId: a.semesterNumber === null ? null : semesterOf.get(a.semesterNumber)!,
              classId: classId.get(a.classKey)!,
              subjectId: BigInt(a.subjectId),
              teacherId: BigInt(a.teacherId),
              periodsPerWeek: a.periodsPerWeek,
            })),
          });

          // Năm mới thành hiện hành (index duy nhất một phần: bỏ cờ năm cũ trước).
          await tx.schoolYear.update({ where: { id: from.id }, data: { isCurrent: false } });
          await tx.schoolYear.update({ where: { id: year.id }, data: { isCurrent: true } });

          const enrolled = await tx.classEnrollment.findMany({ where: { class: { schoolYearId: year.id } }, select: { id: true, studentId: true } });
          const enrollmentOf = new Map(enrolled.map((e) => [e.studentId.toString(), e.id]));
          const enrollmentsOf = (ids: string[]) => ids.map((id) => enrollmentOf.get(id)!);
          const countOf = new Map(check.items.map((i) => [i.key, i.count]));
          const rollover = await tx.yearRollover.create({
            data: {
              fromYearId: from.id,
              toYearId: year.id,
              performedBy: BigInt(actor.id),
              // Chỉ ghi mục thật sự còn dở mà BGH chấp nhận bỏ qua.
              skips: {
                createMany: {
                  data: plan.skips.filter((s) => countOf.has(s.key)).map((s) => ({ checkKey: s.key, affectedCount: countOf.get(s.key)!, reason: s.reason.trim() })),
                  skipDuplicates: true,
                },
              },
              items: {
                createMany: {
                  data: [
                    ...contentItems(await this.contentOf(tx, year.id)),
                    ...items('PROMOTED', enrollmentsOf(groups.promoted)),
                    ...items('REPEATED', enrollmentsOf(groups.repeated)),
                    ...items('GRADUATED', graduatedRows.map((g) => g.id)),
                    ...items('PENDING', groups.pending),
                    ...items('LEFT', groups.left),
                    ...items('REASSIGNED', groups.reassigned),
                  ],
                },
              },
            },
          });

          // Thông báo (kênh web): chỉ tên lớp, không kèm kết quả học tập.
          const nameOf = new Map(plan.classes.map((c) => [c.key, c.name.trim()]));
          const days = await this.lockDays();
          for (const s of plan.students) {
            const uid = BigInt(s.studentId);
            if (s.action === 'CLASS') {
              notices.push({ userId: uid, title: `Năm học ${year.name} đã bắt đầu`, body: `Năm học ${year.name} đã bắt đầu, lớp của em: ${nameOf.get(s.classKey!)}.` });
            } else if (s.action === 'PENDING') {
              notices.push({
                userId: uid,
                title: `Năm học ${year.name} đã bắt đầu`,
                body: `Năm học ${year.name} đã bắt đầu. Em đang chờ xếp lớp; nhà trường sẽ báo lớp của em khi xếp xong.`,
              });
            } else {
              notices.push({
                userId: uid,
                title: `Em đã hoàn thành năm học ${from.name}`,
                body: `Chúc mừng em đã hoàn thành chương trình. Tài khoản của em vẫn xem được điểm trong ${days} ngày, sau đó tự khoá.`,
              });
            }
          }
          const teacherLines = new Map<string, string[]>();
          const add = (tid: string, line: string) => teacherLines.set(tid, [...(teacherLines.get(tid) ?? []), line]);
          for (const c of plan.classes) if (c.homeroomTeacherId) add(c.homeroomTeacherId, `chủ nhiệm lớp ${c.name.trim()}`);
          const subjectName = new Map((await tx.subject.findMany({ select: { id: true, name: true } })).map((s) => [s.id.toString(), s.name]));
          for (const a of plan.assignments) add(a.teacherId, `${subjectName.get(a.subjectId) ?? 'môn'} lớp ${nameOf.get(a.classKey)}`);
          for (const [tid, lines] of teacherLines) {
            const text = lines.join('; ');
            notices.push({
              userId: BigInt(tid),
              title: `Năm học ${year.name} đã bắt đầu`,
              body: `Năm học ${year.name} đã bắt đầu. Gợi ý của thầy/cô (Ban giám hiệu có thể còn điều chỉnh): ${text.length > 600 ? `${text.slice(0, 600)}…` : text}.`,
            });
          }
          return rollover.id;
        },
        { timeout: 120_000, maxWait: 10_000 },
      );
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Năm học này đã được chuyển, hoặc tên năm/lớp bị trùng; tải lại trang để xem trạng thái');
      throw err;
    }
    await this.notifications.notify(notices, 'web');
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'academic.year_rollover',
      targetType: 'school_year',
      targetId: from.id.toString(),
      params: { from: from.name, to: plan.year.name, rollover: createdId.toString(), ...summary, skipped: plan.skips.map((s) => s.key) },
      ok: true,
      ip,
    });
    return this.status(actor);
  }

  // ───────────── Hoàn tác trong 24 giờ ─────────────

  async undo(actor: AuthUser, id: string, ip?: string): Promise<RolloverStatusDto> {
    this.assertCanRun(actor);
    const rollover = await this.prisma.yearRollover.findUnique({ where: { id: parseId(id) }, include: ROLLOVER_INCLUDE });
    if (!rollover) throw new NotFoundException('Không tìm thấy lần chuyển năm học');
    const blockers = await this.undoBlockersOf(rollover);
    if (blockers.length > 0) throw new ConflictException(`Không hoàn tác được: ${blockers.join('; ')}`);
    const toYearId = rollover.toYearId!;
    const toYearName = rollover.toYear!.name;
    const graduatedIds = idsOf(rollover.items, 'GRADUATED', 'PLACED_GRADUATED');
    const recipients = new Set<string>();
    await this.prisma.$transaction(
      async (tx) => {
        // Chặn hoàn tác hai lần cùng lúc.
        const done = await tx.yearRollover.updateMany({
          where: { id: rollover.id, undoneAt: null },
          data: { undoneAt: new Date(), undoneBy: BigInt(actor.id) },
        });
        if (done.count === 0) throw new ConflictException('Lần chuyển năm học này đã được hoàn tác');
        const enrolled = await tx.classEnrollment.findMany({ where: { class: { schoolYearId: toYearId } }, select: { studentId: true } });
        for (const e of enrolled) recipients.add(e.studentId.toString());
        const teachers = await tx.teachingAssignment.findMany({ where: { class: { schoolYearId: toYearId } }, select: { teacherId: true } });
        for (const t of teachers) recipients.add(t.teacherId.toString());
        const homerooms = await tx.schoolClass.findMany({ where: { schoolYearId: toYearId, homeroomTeacherId: { not: null } }, select: { homeroomTeacherId: true } });
        for (const h of homerooms) recipients.add(h.homeroomTeacherId!.toString());
        const graduated = await tx.classEnrollment.findMany({ where: { id: { in: graduatedIds } }, select: { studentId: true } });
        for (const g of graduated) recipients.add(g.studentId.toString());
        for (const p of idsOf(rollover.items, 'PENDING')) recipients.add(p.toString());

        await tx.teachingAssignment.deleteMany({ where: { class: { schoolYearId: toYearId } } });
        await tx.classPeriodQuota.deleteMany({ where: { class: { schoolYearId: toYearId } } });
        await tx.subjectPeriodQuota.deleteMany({ where: { schoolYearId: toYearId } });
        await tx.classEnrollment.deleteMany({ where: { class: { schoolYearId: toYearId } } });
        await tx.schoolClass.deleteMany({ where: { schoolYearId: toYearId } });
        await tx.classEnrollment.updateMany({
          where: { id: { in: graduatedIds }, status: 'GRADUATED' },
          data: { status: 'STUDYING', leftAt: null, note: null },
        });
        for (const prev of ['ACTIVE', 'PENDING'] as const) {
          const ids = idsOf(rollover.items, `LOCKED_${prev}`);
          if (ids.length) await tx.user.updateMany({ where: { id: { in: ids }, status: 'LOCKED' }, data: { status: prev } });
        }
        await tx.schoolYear.update({ where: { id: toYearId }, data: { isCurrent: false } });
        await tx.schoolYear.update({ where: { id: rollover.fromYearId }, data: { isCurrent: true } });
        await tx.schoolYear.delete({ where: { id: toYearId } }); // học kỳ xoá theo (cascade)
      },
      { timeout: 120_000, maxWait: 10_000 },
    );
    await this.notifications.notify(
      [...recipients].map((uid) => ({
        userId: uid,
        title: `Đã hoàn tác chuyển sang năm học ${toYearName}`,
        body: `Ban giám hiệu đã hoàn tác chuyển năm học; năm học ${rollover.fromYear.name} vẫn đang là năm hiện hành. Thông báo về lớp năm ${toYearName} trước đó không còn hiệu lực.`,
      })),
      'web',
    );
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'academic.year_rollover_undo',
      targetType: 'school_year',
      targetId: rollover.fromYearId.toString(),
      params: {
        from: rollover.fromYear.name,
        to: toYearName,
        classes: idsOf(rollover.items, 'CLASS').length,
        enrollments: idsOf(rollover.items, 'PROMOTED', 'REPEATED', 'PLACED').length,
        graduated: graduatedIds.length,
        unlocked: idsOf(rollover.items, 'LOCKED_ACTIVE', 'LOCKED_PENDING').length,
      },
      ok: true,
      ip,
    });
    return this.status(actor);
  }

  // ───────────── Xếp lớp sau (em chờ kiểm tra lại / rèn luyện hè) ─────────────

  async pending(actor: AuthUser): Promise<RolloverPendingDto> {
    this.assertCanRun(actor);
    return this.pendingRows();
  }

  async place(actor: AuthUser, input: RolloverPlace, ip?: string): Promise<{ placed: number; graduated: number }> {
    this.assertCanRun(actor);
    const view = await this.pendingRows();
    if (!view.rolloverId) throw new ConflictException('Chưa có lần chuyển năm học nào đang có hiệu lực');
    const rolloverId = BigInt(view.rolloverId);
    const pendingById = new Map(view.students.map((s) => [s.studentId, s]));
    const classById = new Map(view.classes.map((c) => [c.id, c]));
    const seen = new Set<string>();
    for (const item of input.items) {
      const st = pendingById.get(item.studentId);
      if (!st) throw new BadRequestException('Có học sinh không thuộc danh sách chờ xếp lớp');
      if (seen.has(item.studentId)) throw new BadRequestException(`${st.studentCode} xuất hiện hai lần`);
      seen.add(item.studentId);
      if (item.action === 'CLASS' && (!item.classId || !classById.has(item.classId))) throw new BadRequestException(`${st.studentCode}: chọn lớp của năm học mới`);
      if (item.action === 'GRADUATE' && st.gradeLevel < MAX_GRADE_LEVEL) throw new BadRequestException(`${st.studentCode} không học lớp ${MAX_GRADE_LEVEL}, không ra trường được`);
    }
    const fromYear = await this.prisma.yearRollover.findUniqueOrThrow({ where: { id: rolloverId }, include: { fromYear: true } });
    const leftAt = dateOf(graduateLeftAt(vnToday(), day(fromYear.fromYear.endDate)));
    const notices: { userId: string; title: string; body: string }[] = [];
    const result = await this.prisma.$transaction(async (tx) => {
      const rollover = await tx.yearRollover.findUniqueOrThrow({ where: { id: rolloverId } });
      const added: RolloverItem[] = [];
      let placed = 0;
      let graduated = 0;
      for (const item of input.items) {
        if (item.action === 'CLASS') {
          const cls = classById.get(item.classId!)!;
          const row = await tx.classEnrollment.create({
            data: { studentId: BigInt(item.studentId), classId: BigInt(cls.id), note: item.note?.trim() || null },
          });
          added.push(...items('PLACED', [row.id]));
          notices.push({ userId: item.studentId, title: `Đã có lớp năm học ${view.toYearName}`, body: `Lớp của em năm học ${view.toYearName}: ${cls.name}.` });
          placed++;
        } else {
          const old = await tx.classEnrollment.findFirstOrThrow({ where: { studentId: BigInt(item.studentId), class: { schoolYearId: rollover.fromYearId }, status: 'STUDYING' } });
          await tx.classEnrollment.update({ where: { id: old.id }, data: { status: 'GRADUATED', leftAt, note: `Ra trường sau năm học ${view.fromYearName}` } });
          added.push(...items('PLACED_GRADUATED', [old.id]));
          notices.push({ userId: item.studentId, title: `Em đã hoàn thành năm học ${view.fromYearName}`, body: 'Chúc mừng em đã hoàn thành chương trình. Tài khoản của em vẫn xem được điểm một thời gian, sau đó tự khoá.' });
          graduated++;
        }
      }
      // Ghi cả các em xếp sau, để hoàn tác (nếu còn trong 24 giờ) không coi đây là dữ liệu mới.
      await tx.rolloverItem.createMany({ data: added.map((i) => ({ ...i, rolloverId: rollover.id })) });
      return { placed, graduated };
    });
    await this.notifications.notify(notices, 'web');
    await this.audit.record({ userId: actor.id, channel: 'web', action: 'academic.rollover_place', params: result, ok: true, ip });
    return result;
  }

  // ───────────── Khoá tài khoản ra trường sau N ngày (job hằng ngày) ─────────────

  async lockGraduates(now = new Date()): Promise<number> {
    const days = await this.lockDays();
    const today = vnToday(now);
    const current = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    const rows = await this.prisma.classEnrollment.findMany({
      where: { status: 'GRADUATED', leftAt: { not: null }, student: { user: { status: { not: 'LOCKED' } } } },
      select: { studentId: true, class: { select: { schoolYearId: true } }, leftAt: true, student: { select: { user: { select: { status: true } } } } },
    });
    let locked = 0;
    for (const r of rows) {
      if (!graduateLockDue(day(r.leftAt!), days, today)) continue;
      // Em học lại ở năm hiện hành (bất thường) thì không khoá.
      if (current && (await this.prisma.classEnrollment.count({ where: { studentId: r.studentId, class: { schoolYearId: current.id } } })) > 0) continue;
      const previous = r.student.user.status === 'PENDING' ? 'PENDING' : 'ACTIVE';
      await this.prisma.$transaction(async (tx) => {
        await tx.user.update({ where: { id: r.studentId }, data: { status: 'LOCKED' } });
        await tx.userToken.updateMany({ where: { purpose: 'REFRESH', userId: r.studentId, revokedAt: null }, data: { revokedAt: new Date() } });
        const rollover = await tx.yearRollover.findFirst({ where: { fromYearId: r.class.schoolYearId, undoneAt: null } });
        if (rollover) await tx.rolloverItem.createMany({ data: items(`LOCKED_${previous}`, [r.studentId]).map((i) => ({ ...i, rolloverId: rollover.id })), skipDuplicates: true });
      });
      locked++;
    }
    if (locked > 0) {
      await this.audit.record({ userId: null, channel: 'scheduler', action: 'academic.graduate_lock', params: { locked, days }, ok: true });
      this.logger.log(`Đã khoá ${locked} tài khoản học sinh ra trường quá ${days} ngày`);
    }
    return locked;
  }

  // ───────────── Nội bộ ─────────────

  // Tên năm đến; hoàn tác đã xoá năm đó thì lấy theo nhật ký lúc chuyển (nhật ký đã dọn thì theo tên gợi ý).
  private async toYearName(r: RolloverRow): Promise<string> {
    if (r.toYear) return r.toYear.name;
    const log = await this.prisma.auditLog.findFirst({
      where: { action: 'academic.year_rollover', targetId: r.fromYearId, payload: { path: ['params', 'rollover'], equals: r.id.toString() } },
      select: { payload: true },
    });
    return (log?.payload as { params?: { to?: string } } | undefined)?.params?.to ?? suggestYearName(r.fromYear.name);
  }

  private canRun(actor: AuthUser): boolean {
    return can(actor, 'academic:manage') && can(actor, 'score:read:all');
  }

  // Bước xếp học sinh dùng kết quả cuối năm: cần cả quyền xem mọi điểm (BGH), ADMIN không chạy được.
  private assertCanRun(actor: AuthUser): void {
    assertPermission(actor, 'academic:manage');
    assertPermission(actor, 'score:read:all');
  }

  private async currentYearOrThrow(): Promise<FromYear> {
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new NotFoundException(NOT_CURRENT);
    return year;
  }

  private async lockDays(): Promise<number> {
    const v = Number(await this.settings.effective('academic.graduate_lock_days'));
    return Number.isFinite(v) && v >= 0 ? v : 30;
  }

  private async electiveBelow(): Promise<number> {
    const v = Number(String(await this.settings.effective('academic.elective_review_below')).replace(',', '.'));
    return Number.isFinite(v) ? v : 5;
  }

  private async checkOf(year: FromYear): Promise<RolloverCheckDto> {
    const yearRef = { id: year.id.toString(), name: year.name, startDate: day(year.startDate), endDate: day(year.endDate) };
    const inYear = { semester: { schoolYearId: year.id } };
    const [semesters, studying, snaps, drafts, adjustments, timetables, rolled] = await Promise.all([
      this.prisma.semester.findMany({ where: { schoolYearId: year.id }, include: { scoreLock: true }, orderBy: { number: 'asc' } }),
      this.prisma.classEnrollment.findMany({ where: { class: { schoolYearId: year.id }, status: 'STUDYING' }, select: { studentId: true, class: { select: { ...CLASS_NAME_SELECT } } } }),
      loadTermSnapshots(this.prisma, { schoolYearId: year.id, term: null }),
      this.prisma.assessmentClass.findMany({ where: { publishedAt: null, assessment: { ...inYear, cancelledAt: null } }, select: { class: { select: { ...CLASS_NAME_SELECT } }, assessment: { select: { code: true } } } }),
      this.prisma.scoreAdjustment.findMany({ where: { status: 'PENDING', assessment: inYear }, select: { id: true, assessmentId: true, studentId: true, requestedAt: true, assessment: { select: { code: true, semester: { select: { schoolYearId: true } } } } } }),
      this.prisma.timetable.findMany({ where: { status: 'DRAFT', ...inYear }, select: { name: true } }),
      this.prisma.yearRollover.count({ where: { fromYearId: year.id, undoneAt: null } }),
    ]);
    const adjustmentClass = await adjustmentClasses(this.prisma, adjustments);
    const snapped = new Set(snaps.map((s) => s.studentId.toString()));
    const byClass = (names: string[]) => {
      const counts = new Map<string, number>();
      for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
      return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'vi')).map(([n, c]) => `${n}: ${c} em`);
    };
    const item = (key: RolloverCheckKey, count: number, details: string[]): RolloverCheckItemDto => ({
      key,
      label: ROLLOVER_CHECK_NAMES[key],
      count,
      hard: ROLLOVER_HARD_CHECKS.includes(key),
      details: details.slice(0, 50),
    });
    const unlocked = semesters.filter((s) => !s.scoreLock);
    const notFinal = studying.filter((e) => !snapped.has(e.studentId.toString()));
    const incomplete = snaps.filter(({ row }) => row.outcome === null || row.learning === null || row.conduct === null);
    const unpublished = snaps.filter((s) => !s.publishedAt);
    const items = [
      item('SEMESTER_UNLOCKED', unlocked.length + (semesters.length === 0 ? 1 : 0), semesters.length === 0 ? ['Năm học chưa có học kỳ'] : unlocked.map(semesterName)),
      item('YEAR_NOT_FINALIZED', notFinal.length, byClass(notFinal.map((e) => className(e.class)))),
      item('UNPUBLISHED_ASSESSMENTS', drafts.length, drafts.map((d) => `${d.assessment.code} – lớp ${className(d.class)}`)),
      item('PENDING_ADJUSTMENTS', adjustments.length, adjustments.map((a) => `${a.assessment.code} – lớp ${classNameOf(adjustmentClass.get(a.id.toString())) ?? '?'}`)),
      item(
        'INCOMPLETE_RESULTS',
        incomplete.length,
        incomplete.map(({ row }) => `${row.studentCode} ${row.fullName} (${row.className})`.trim()),
      ),
      item('UNPUBLISHED_RESULTS', unpublished.length, byClass(unpublished.map((s) => s.row.className))),
      item('DRAFT_TIMETABLES', timetables.length, timetables.map((t) => t.name)),
    ].filter((i) => i.count > 0);
    return { fromYear: yearRef, items, alreadyRolled: rolled > 0 };
  }

  private async facts(year: FromYear): Promise<Facts> {
    const [classes, enrollments, snaps, electives, teachers, electiveBelow] = await Promise.all([
      this.prisma.schoolClass.findMany({
        where: { schoolYearId: year.id },
        include: { combination: true, grade: true, homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT } },
      }),
      this.prisma.classEnrollment.findMany({
        where: { class: { schoolYearId: year.id } },
        include: { student: { select: { studentCode: true, user: { select: { fullName: true } } } } },
      }),
      loadTermSnapshots(this.prisma, { schoolYearId: year.id, term: null }),
      this.prisma.subject.findMany({ where: { isElective: true }, select: { id: true } }),
      this.prisma.teacherProfile.findMany({ select: { userId: true, ...HOMEROOM_TEACHER_SELECT } }),
      this.electiveBelow(),
    ]);
    const classOf = new Map(classes.map((c) => [c.id.toString(), c]));
    const snapOf = new Map(snaps.map((s) => [s.studentId.toString(), s.row]));
    const electiveIds = new Set(electives.map((e) => e.id.toString()));
    const students: Facts['students'] = enrollments
      .map((e) => {
        const cls = classOf.get(e.classId.toString())!;
        const snap = snapOf.get(e.studentId.toString());
        const outcome: YearOutcome | null = snap?.outcome ?? null;
        const subjects = (snap?.subjects ?? []).filter(
          (s) => electiveIds.has(s.subjectId) && s.gradingType === 'SCORE',
        );
        return {
          studentId: e.studentId.toString(),
          studentCode: e.student.studentCode,
          fullName: e.student.user.fullName,
          fromClassId: cls.id.toString(),
          fromClassName: className(cls),
          gradeLevel: cls.grade.level,
          status: e.status,
          group: rolloverGroup({ status: e.status, outcome, gradeLevel: cls.grade.level }),
          outcome,
          electives: subjects.map((s) => ({ subjectId: s.subjectId, subjectName: s.subjectName, average: s.retest?.value ?? s.average })),
        };
      })
      .sort((a, b) => a.gradeLevel - b.gradeLevel || a.fromClassName.localeCompare(b.fromClassName, 'vi') || a.fullName.localeCompare(b.fullName, 'vi'));
    return {
      year,
      classes: classes.map((c) => ({
        id: c.id.toString(),
        name: className(c),
        gradeLevel: c.grade.level,
        subjectCombo: c.combination?.name ?? null,
        sessions: c.sessions,
        homeroomTeacherId: c.homeroomTeacherId?.toString() ?? null,
        homeroomName: c.homeroomTeacher?.user.fullName ?? null,
        homeroomInactive: !!c.homeroomTeacherId && homeroomProblem(c) === 'INACTIVE',
        homeroomProblemText: c.homeroomTeacherId ? homeroomProblemText(c) : null,
      })),
      students,
      teachers: new Map(
        teachers.map((t) => [
          t.userId.toString(),
          { name: t.user.fullName, locked: t.user.status === 'LOCKED', inactive: homeroomProblem({ homeroomTeacherId: t.userId, homeroomTeacher: t }) !== null },
        ]),
      ),
      electiveBelow,
    };
  }

  // Kiểm tra lại toàn bộ: các mục còn dở (bỏ qua phải có lý do), rồi kế hoạch (hàm thuần checkPlan).
  private async validate(year: FromYear, plan: RolloverPlan) {
    const [check, facts, years, grades, subjects, gradeQuotas] = await Promise.all([
      this.checkOf(year),
      this.facts(year),
      this.prisma.schoolYear.findMany({ select: { name: true } }),
      this.prisma.grade.findMany({ select: { level: true } }),
      this.prisma.subject.findMany({ select: { id: true } }),
      this.prisma.subjectPeriodQuota.count({ where: { schoolYearId: year.id } }),
    ]);
    const planFacts: PlanFacts = {
      fromYear: { name: year.name, startDate: day(year.startDate), endDate: day(year.endDate) },
      existingYearNames: years.map((y) => y.name),
      oldClassIds: new Set(facts.classes.map((c) => c.id)),
      gradeLevels: new Set(grades.map((g) => g.level)),
      students: facts.students,
      teachers: facts.teachers,
      oldHomeroomProblems: new Map(
        facts.classes.filter((c) => c.homeroomInactive && c.homeroomProblemText).map((c) => [c.id, { className: c.name, text: c.homeroomProblemText! }]),
      ),
      subjectIds: new Set(subjects.map((s) => s.id.toString())),
    };
    const result = checkPlan(plan, planFacts, gradeQuotas);
    const errors: string[] = [];
    if (check.alreadyRolled) errors.push(`Năm học ${year.name} đã được chuyển`);
    const skipped = new Map(plan.skips.map((s) => [s.key, s.reason]));
    for (const i of check.items) {
      if (i.hard) errors.push(`${i.label}: ${i.count}. Cần hoàn tất trước khi chuyển năm học`);
      else if (!skipped.get(i.key)?.trim()) errors.push(`${i.label}: ${i.count}. Hoàn tất hoặc ghi lý do bỏ qua`);
    }
    return { ...result, check, errors: [...errors, ...result.errors] };
  }

  // Nội dung năm mới, để ghi lại lúc chuyển và so sánh khi hoàn tác.
  private async contentOf(db: Prisma.TransactionClient | PrismaService, yearId: bigint): Promise<YearContent & { enrollmentsNotStudying: number }> {
    const [classes, enrollments, gradeQuotas, classQuotas, assignments] = await Promise.all([
      db.schoolClass.findMany({ where: { schoolYearId: yearId }, select: { id: true, ...CLASS_NAME_SELECT, homeroomTeacherId: true, combination: { select: { name: true } }, sessions: true } }),
      db.classEnrollment.findMany({ where: { class: { schoolYearId: yearId } }, select: { id: true, status: true } }),
      db.subjectPeriodQuota.findMany({ where: { schoolYearId: yearId }, select: { gradeId: true, subjectId: true, periodsPerWeek: true } }),
      db.classPeriodQuota.findMany({ where: { class: { schoolYearId: yearId } }, select: { classId: true, subjectId: true, periodsPerWeek: true } }),
      db.teachingAssignment.findMany({ where: { class: { schoolYearId: yearId } }, select: { id: true, teacherId: true, periodsPerWeek: true, semesterId: true } }),
    ]);
    return {
      classes: classes.map((c) => ({ id: c.id.toString(), name: className(c), homeroomTeacherId: c.homeroomTeacherId?.toString() ?? null, subjectCombo: c.combination?.name ?? null, sessions: c.sessions })),
      enrollmentIds: enrollments.map((e) => e.id.toString()),
      enrollmentsNotStudying: enrollments.filter((e) => e.status !== 'STUDYING').length,
      gradeQuotas: gradeQuotas.map((q) => ({ id: `${q.gradeId}:${q.subjectId}`, periodsPerWeek: q.periodsPerWeek })),
      classQuotas: classQuotas.map((q) => ({ id: `${q.classId}:${q.subjectId}`, periodsPerWeek: q.periodsPerWeek })),
      assignments: assignments.map((a) => ({ id: a.id.toString(), teacherId: a.teacherId.toString(), periodsPerWeek: a.periodsPerWeek, semesterId: a.semesterId?.toString() ?? null })),
    };
  }

  private async undoBlockersOf(r: RolloverRow): Promise<string[]> {
    if (r.undoneAt) return ['Lần chuyển năm học này đã được hoàn tác'];
    if (!r.toYearId) return ['Năm học mới không còn'];
    const toYearId = r.toYearId;
    const sem = { semester: { schoolYearId: toYearId } };
    const cls = { class: { schoolYearId: toYearId } };
    const [toYear, later, current, assessments, timetables, conduct, terms, deadlines, locks, transfers, reopens, adjustments, announcements, events, quizzes, library, reportPeriods, reportCards] =
      await Promise.all([
        this.prisma.schoolYear.findUnique({ where: { id: toYearId }, select: { isCurrent: true } }),
        this.prisma.yearRollover.count({ where: { fromYearId: toYearId, undoneAt: null } }),
        this.contentOf(this.prisma, toYearId),
        this.prisma.assessment.count({ where: sem }),
        this.prisma.timetable.count({ where: sem }),
        this.prisma.conductRating.count({ where: sem }),
        this.prisma.termResult.count({ where: { schoolYearId: toYearId } }),
        this.prisma.scoreDeadline.count({ where: sem }),
        this.prisma.scoreLock.count({ where: sem }),
        this.prisma.classTransfer.count({ where: { fromClass: { schoolYearId: toYearId } } }),
        this.prisma.editReopen.count({ where: cls }),
        this.prisma.scoreAdjustment.count({ where: { assessment: sem } }),
        this.prisma.announcement.count({ where: cls }),
        this.prisma.event.count({ where: cls }),
        this.prisma.quizClass.count({ where: cls }),
        this.prisma.libraryItemClass.count({ where: cls }),
        // Bước 53: đợt báo điểm và phiếu liên lạc đã gửi của năm mới.
        this.prisma.reportPeriod.count({ where: { semester: { schoolYearId: toYearId } } }),
        this.prisma.reportCard.count({ where: { period: { semester: { schoolYearId: toYearId } }, versions: { some: {} } } }),
      ]);
    return undoBlockers({
      performedAt: r.performedAt,
      now: new Date(),
      undone: false,
      toYearIsCurrent: !!toYear?.isCurrent,
      laterRollover: later > 0,
      items: r.items,
      current,
      newData: {
        'đợt thi': assessments,
        'phiên bản thời khoá biểu': timetables,
        'đánh giá rèn luyện': conduct,
        'bản tổng kết': terms,
        'hạn nhập điểm hoặc khoá sổ': deadlines + locks,
        'lần chuyển lớp': transfers,
        'đề nghị điều chỉnh điểm': adjustments,
        'lần mở lại rèn luyện hoặc điều chỉnh điểm': reopens,
        'thông báo hoặc sự kiện gắn lớp năm mới': announcements + events,
        'trắc nghiệm hoặc tài liệu gắn lớp năm mới': quizzes + library,
        'đợt báo điểm': reportPeriods,
        'phiếu liên lạc đã gửi': reportCards,
      },
    });
  }

  // Em chờ xếp lớp: còn đang học ở năm đi của lần chuyển đang có hiệu lực mà chưa có lớp ở năm mới.
  private async pendingRows(): Promise<RolloverPendingDto & { rolloverId: string | null }> {
    const current = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true } });
    const rollover = current
      ? await this.prisma.yearRollover.findFirst({ where: { toYearId: current.id, undoneAt: null }, include: { fromYear: true } })
      : null;
    const electiveBelow = await this.electiveBelow();
    if (!rollover || !current) return { rolloverId: null, fromYearName: null, toYearName: current?.name ?? null, electiveBelow, students: [], classes: [] };
    const [facts, placed, classes] = await Promise.all([
      this.facts(rollover.fromYear),
      this.prisma.classEnrollment.findMany({ where: { class: { schoolYearId: current.id } }, select: { studentId: true, classId: true } }),
      this.prisma.schoolClass.findMany({ where: { schoolYearId: current.id }, include: { grade: true }, orderBy: CLASS_ORDER }),
    ]);
    const placedIds = new Set(placed.map((p) => p.studentId.toString()));
    const nextOf = new Map(facts.classes.map((c) => [c.id, nextClassName(c.name, c.gradeLevel).name]));
    const classList = classes.map((c) => ({ id: c.id.toString(), name: className(c), gradeLevel: c.grade.level }));
    // Lớp kế tiếp của một lớp cũ: theo tên (10A1 → 11A1); đã đổi tên thì là lớp mới đang có nhiều bạn cùng lớp cũ lên nhất.
    const levelOf = new Map(classList.map((c) => [c.id, c.gradeLevel]));
    const newClassOf = new Map(placed.map((p) => [p.studentId.toString(), p.classId.toString()]));
    const votes = new Map<string, Map<string, number>>();
    for (const s of facts.students) {
      const to = newClassOf.get(s.studentId);
      if (!to || (levelOf.get(to) ?? 0) <= s.gradeLevel) continue;
      const count = votes.get(s.fromClassId) ?? new Map<string, number>();
      votes.set(s.fromClassId, count.set(to, (count.get(to) ?? 0) + 1));
    }
    const byMajority = new Map([...votes].map(([id, count]) => [id, [...count].sort((a, b) => b[1] - a[1])[0]![0]]));
    const students = facts.students
      .filter((s) => s.status === 'STUDYING' && !placedIds.has(s.studentId))
      .map((s) => {
        let suggestedClassId: string | null = null;
        if (s.group === 'PROMOTE') suggestedClassId = classList.find((c) => c.name.toLowerCase() === nextOf.get(s.fromClassId)?.toLowerCase())?.id ?? byMajority.get(s.fromClassId) ?? null;
        if (s.group === 'REPEAT') {
          const same = classList.filter((c) => c.gradeLevel === s.gradeLevel);
          suggestedClassId = (same.find((c) => c.name.toLowerCase() === s.fromClassName.toLowerCase()) ?? same[0])?.id ?? null;
        }
        return {
          studentId: s.studentId,
          studentCode: s.studentCode,
          fullName: s.fullName,
          fromClassId: s.fromClassId,
          fromClassName: s.fromClassName,
          gradeLevel: s.gradeLevel,
          outcome: s.outcome,
          group: s.group,
          suggestedClassId,
          electives: s.electives,
          lowElectives: lowElectives(s.electives, electiveBelow),
        };
      });
    return { rolloverId: rollover.id.toString(), fromYearName: rollover.fromYear.name, toYearName: current.name, electiveBelow, students, classes: classList };
  }
}

