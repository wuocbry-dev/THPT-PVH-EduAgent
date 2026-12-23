import { BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { AdjustmentReopenDto, GradingType, ScoreAdjustmentDto, ScoreStatus, ScoreVerdict } from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { assertYearOpen, closedYearMessage, closedYearName } from '../academic/school-year-guard.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { ScoreChangeNotifier } from './score-change-notifier.service.js';
import type { AdjustmentReopenInput, AdjustmentsQuery, CreateAdjustmentInput, ReviewAdjustmentInput } from './dto/score-views.dto.js';
import { desiredFromInput, diffScore, type DesiredScore } from './score-rules.js';
import { ScoresService } from './scores.service.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { className, type ClassNameParts } from '../academic/class-name.js';
import { adjustmentClasses } from './adjustment-class.js';
import { setChangeContext } from './change-context.js';

const INCLUDE = {
  assessment: { include: { subject: true, semester: true } },
  student: { select: { fullName: true, studentProfile: { select: { studentCode: true } } } },
  requester: { select: { fullName: true } },
  reviewer: { select: { fullName: true } },
} satisfies Prisma.ScoreAdjustmentInclude;
type StoredRow = Prisma.ScoreAdjustmentGetPayload<{ include: typeof INCLUDE }>;
type AdjustmentRow = StoredRow & { class: { id: bigint } & ClassNameParts };

const num = (v: Prisma.Decimal | null) => (v === null ? null : Number(v));
const text = (v: Prisma.Decimal | null) => (v === null ? null : String(Number(v)));
type Cell = { value: number | null; verdict: ScoreVerdict | null; status: ScoreStatus | null };
const sameScore = (a: Cell, b: Cell) => a.value === b.value && a.verdict === b.verdict && a.status === b.status;

// Sau khi một điểm được điều chỉnh (đã ghi xong): tổng kết đã chốt của học sinh được tính lại (bước 34).
export type AdjustmentListener = (change: { studentId: bigint; semesterId: bigint; approvedBy: string; reason: string }) => Promise<void>;

// Điều chỉnh điểm sau hạn (bước 19). Khi đợt đã quá hạn hoặc học kỳ đã khoá sổ, giáo viên được phân công không sửa trực tiếp
// mà gửi đề nghị (điểm mới + lý do bắt buộc); Ban giám hiệu (assessment:manage) duyệt thì điểm mới được ghi vào scores và
// score_history (source ADJUST, changed_by = giáo viên, approved_by = BGH). audit_logs không chứa giá trị điểm.
@Injectable()
export class ScoreAdjustmentsService {
  private readonly logger = new Logger(ScoreAdjustmentsService.name);
  private readonly listeners: AdjustmentListener[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly scores: ScoresService,
    private readonly notifications: NotificationsService,
    private readonly changes: ScoreChangeNotifier,
  ) {}

  onApproved(listener: AdjustmentListener): void {
    this.listeners.push(listener);
  }

  async create(actor: AuthUser, input: CreateAdjustmentInput, ip?: string): Promise<ScoreAdjustmentDto> {
    assertPermission(actor, 'score:enter');
    const ctx = await this.scores.access(actor, input.assessmentId, input.classId);
    if (!ctx.inScope) throw new ForbiddenException('Chỉ giáo viên được phân công lớp–môn này mới đề nghị điều chỉnh điểm');
    this.scores.assertNotCancelled(ctx); // bước 36: đợt đã huỷ không nhận điểm
    // Năm học đã kết thúc (bước 35): chỉ gửi được khi BGH đang mở lại điều chỉnh cho lớp này.
    if (ctx.yearClosed && !ctx.adjustOpenUntil) {
      throw new ConflictException(`${closedYearMessage(ctx.yearClosed)} Lớp ${className(ctx.ac.class)} chưa được mở lại.`);
    }
    if (!ctx.deadlinePassed) throw new ConflictException('Đợt thi còn trong hạn nhập điểm, hãy sửa trực tiếp trên bảng điểm');
    await this.scores.limitWrites(actor);

    const student = (await this.scores.editableStudents(ctx)).get(input.studentId);
    if (!student) throw new BadRequestException('Học sinh không thuộc lớp của đợt thi này');
    this.scores.assertEditable(student);
    const current = await this.prisma.score.findUnique({
      where: { assessmentId_studentId: { assessmentId: ctx.ac.assessmentId, studentId: student.id } },
    });
    if (current?.status === 'EXEMPT') throw new ConflictException('Học sinh được Ban giám hiệu miễn, không đề nghị điều chỉnh được');

    const desired = this.desired(ctx.ac.assessment.subject.gradingType, input, student.code);
    const stored = current ? { value: num(current.value), verdict: current.verdict, status: current.status, note: current.note } : null;
    if (!diffScore(stored, desired)) throw new BadRequestException('Điểm đề nghị giống điểm hiện tại');

    let row: AdjustmentRow;
    try {
      const created = await this.prisma.scoreAdjustment.create({
        data: {
          assessmentId: ctx.ac.assessmentId,
          studentId: student.id,
          oldValue: current?.value ?? null,
          oldVerdict: current?.verdict ?? null,
          oldStatus: current?.status ?? null,
          newValue: desired?.value ?? null,
          newVerdict: desired?.verdict ?? null,
          newStatus: desired?.status ?? null,
          newNote: desired?.note ?? null,
          reason: input.reason,
          requestedBy: BigInt(actor.id),
        },
        include: INCLUDE,
      });
      row = { ...created, class: { ...ctx.ac.class, id: ctx.ac.classId } };
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Học sinh này đã có một đề nghị điều chỉnh đang chờ duyệt cho đợt thi');
      throw err;
    }
    await this.record(actor, 'score.adjust.request', row, ip);
    await this.notifyManagers(row);
    return this.toDto(row);
  }

  // BGH (assessment:manage): mọi đề nghị. Giáo viên: đề nghị của chính mình.
  async list(actor: AuthUser, query: AdjustmentsQuery): Promise<ScoreAdjustmentDto[]> {
    const manager = can(actor, 'assessment:manage');
    if (!manager) assertPermission(actor, 'score:enter');
    const rows = await this.prisma.scoreAdjustment.findMany({
      where: { status: query.status, requestedBy: manager ? undefined : BigInt(actor.id) },
      include: INCLUDE,
      orderBy: [{ requestedAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    return (await this.withClass(rows)).map((r) => this.toDto(r));
  }

  // Duyệt: kiểm tra điểm hiện tại vẫn đúng như lúc gửi đề nghị rồi ghi điểm mới, tất cả trong một transaction.
  async approve(actor: AuthUser, id: string, input: ReviewAdjustmentInput, ip?: string): Promise<ScoreAdjustmentDto> {
    assertPermission(actor, 'assessment:manage');
    await this.scores.limitWrites(actor);
    const adjId = parseId(id);
    const applied = await this.prisma.$transaction(async (tx) => {
      const adj = await tx.scoreAdjustment.findUnique({
        where: { id: adjId },
        include: { assessment: { select: { semesterId: true, cancelledAt: true, code: true, semester: { select: { schoolYearId: true } } } } },
      });
      if (!adj) throw new NotFoundException('Đề nghị điều chỉnh không tồn tại');
      if (adj.status !== 'PENDING') throw new ConflictException('Đề nghị đã được xử lý');
      if (adj.assessment.cancelledAt) throw new ConflictException(`Đợt ${adj.assessment.code} đã bị huỷ; hãy từ chối đề nghị này`);
      const classId = (await adjustmentClasses(tx, [adj])).get(adj.id.toString())?.id;
      if (!classId) throw new ConflictException('Học sinh không còn thuộc lớp nào của năm học này');
      // Năm cũ: chỉ duyệt khi lớp đang được mở lại (cùng ngoại lệ với lúc gửi).
      await assertYearOpen(tx, adj.assessment.semester.schoolYearId, { kind: 'adjustment', classId });
      const current = await tx.score.findUnique({ where: { assessmentId_studentId: { assessmentId: adj.assessmentId, studentId: adj.studentId } } });
      const now = { value: num(current?.value ?? null), verdict: current?.verdict ?? null, status: current?.status ?? null };
      if (!sameScore(now, { value: num(adj.oldValue), verdict: adj.oldVerdict, status: adj.oldStatus })) {
        throw new ConflictException('Điểm đã thay đổi kể từ khi gửi đề nghị; hãy từ chối để giáo viên gửi lại');
      }
      if (current?.status === 'EXEMPT') throw new ConflictException('Học sinh được miễn, không áp dụng được đề nghị');

      const desired: DesiredScore = adj.newStatus
        ? { value: num(adj.newValue), verdict: adj.newVerdict, status: adj.newStatus as 'GRADED' | 'ABSENT', note: adj.newNote }
        : null;
      const stored = current ? { value: num(current.value), verdict: current.verdict, status: current.status, note: current.note } : null;
      const change = diffScore(stored, desired);
      // Lịch sử do trigger ghi: người thay đổi là giáo viên đề nghị, người duyệt là BGH.
      if (change) await setChangeContext(tx, { userId: adj.requestedBy, scoreSource: 'ADJUST', approvedBy: actor.id, reason: adj.reason });
      if (change === 'DELETE') {
        await tx.score.delete({ where: { assessmentId_studentId: { assessmentId: adj.assessmentId, studentId: adj.studentId } } });
      } else if (change) {
        const data = {
          value: desired!.value,
          verdict: desired!.verdict ?? null,
          status: desired!.status,
          note: desired!.note,
          enteredBy: adj.requestedBy,
          classId,
        };
        if (change === 'CREATE') await tx.score.create({ data: { ...data, assessmentId: adj.assessmentId, studentId: adj.studentId } });
        else await tx.score.update({ where: { assessmentId_studentId: { assessmentId: adj.assessmentId, studentId: adj.studentId } }, data });
      }
      // Cập nhật có điều kiện: hai người duyệt cùng lúc thì chỉ một người thành công.
      const done = await tx.scoreAdjustment.updateMany({
        where: { id: adjId, status: 'PENDING' },
        data: { status: 'APPROVED', reviewedBy: BigInt(actor.id), reviewedAt: new Date(), reviewNote: input.note?.trim() || null },
      });
      if (done.count === 0) throw new ConflictException('Đề nghị đã được xử lý');
      const published = !!change && (await tx.assessmentClass.count({ where: { assessmentId: adj.assessmentId, classId, publishedAt: { not: null } } })) > 0;
      return { studentId: adj.studentId, semesterId: adj.assessment.semesterId, reason: adj.reason, assessmentId: adj.assessmentId, published };
    });
    // Bước 37: điểm đã công bố được sửa qua điều chỉnh: báo học sinh ngay (kênh web, không kèm giá trị điểm).
    if (applied.published) await this.changes.sendNow(applied.assessmentId, applied.studentId);
    // Tổng kết đã chốt của em được tính lại; lỗi ở đây không huỷ điểm đã duyệt, chỉ ghi log.
    for (const listener of this.listeners) {
      try {
        await listener({ studentId: applied.studentId, semesterId: applied.semesterId, reason: applied.reason, approvedBy: actor.id });
      } catch (err) {
        this.logger.error(`Không cập nhật được tổng kết sau điều chỉnh: ${describeError(err)}`, err instanceof Error ? err.stack : undefined);
      }
    }
    return this.finish(actor, adjId, 'score.adjust.approve', ip, 'đã được duyệt');
  }

  async reject(actor: AuthUser, id: string, input: ReviewAdjustmentInput, ip?: string): Promise<ScoreAdjustmentDto> {
    assertPermission(actor, 'assessment:manage');
    const note = input.note?.trim();
    if (!note) throw new BadRequestException('Cần ghi lý do từ chối');
    const adjId = parseId(id);
    await this.pendingOrThrow(adjId);
    const done = await this.prisma.scoreAdjustment.updateMany({
      where: { id: adjId, status: 'PENDING' },
      data: { status: 'REJECTED', reviewedBy: BigInt(actor.id), reviewedAt: new Date(), reviewNote: note },
    });
    if (done.count === 0) throw new ConflictException('Đề nghị đã được xử lý');
    return this.finish(actor, adjId, 'score.adjust.reject', ip, 'bị từ chối');
  }

  // Giáo viên rút lại đề nghị của chính mình khi còn chờ duyệt.
  async cancel(actor: AuthUser, id: string, ip?: string): Promise<ScoreAdjustmentDto> {
    assertPermission(actor, 'score:enter');
    const adjId = parseId(id);
    const adj = await this.prisma.scoreAdjustment.findUnique({ where: { id: adjId } });
    if (!adj || adj.requestedBy.toString() !== actor.id) throw new ForbiddenException('Bạn chỉ huỷ được đề nghị do mình gửi');
    const done = await this.prisma.scoreAdjustment.updateMany({ where: { id: adjId, status: 'PENDING' }, data: { status: 'CANCELLED' } });
    if (done.count === 0) throw new ConflictException('Đề nghị đã được xử lý');
    const row = (await this.withClass([await this.prisma.scoreAdjustment.findUniqueOrThrow({ where: { id: adjId }, include: INCLUDE })]))[0]!;
    await this.record(actor, 'score.adjust.cancel', row, ip);
    return this.toDto(row);
  }

  // ───────────── Mở lại điều chỉnh điểm năm cũ (bước 35) ─────────────

  // BGH mở lại cho một lớp của năm học đã kết thúc: trong hạn, giáo viên đã dạy lớp gửi đề nghị, BGH duyệt như thường.
  async reopen(actor: AuthUser, input: AdjustmentReopenInput, ip?: string): Promise<AdjustmentReopenDto> {
    assertPermission(actor, 'assessment:manage');
    const cls = await this.prisma.schoolClass.findUnique({ where: { id: parseId(input.classId) }, include: { grade: true, schoolYear: true } });
    if (!cls) throw new NotFoundException('Lớp không tồn tại');
    if (!(await closedYearName(this.prisma, cls.schoolYearId))) {
      throw new BadRequestException(`Lớp ${className(cls)} thuộc năm học còn mở; giáo viên gửi đề nghị điều chỉnh như thường`);
    }
    const now = new Date();
    const row = await this.prisma.editReopen.create({
      data: { kind: 'ADJUSTMENT', classId: cls.id, reason: input.reason.trim(), until: new Date(now.getTime() + input.days * 86_400_000), openedBy: BigInt(actor.id), openedAt: now },
      include: { class: { include: { grade: true, schoolYear: true } }, opener: { select: { fullName: true } } },
    });
    const teachers = await this.prisma.teachingAssignment.findMany({ where: { classId: cls.id }, select: { teacherId: true }, distinct: ['teacherId'] });
    await this.notifications.notify(
      teachers.map((t) => ({
        userId: t.teacherId,
        title: `Mở lại điều chỉnh điểm lớp ${className(cls)} (${cls.schoolYear.name})`,
        body: `Ban giám hiệu mở lại điều chỉnh điểm lớp ${className(cls)} năm học ${cls.schoolYear.name} đến ${row.until.toISOString()}. Lý do: ${row.reason}`,
      })),
      'web',
    );
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'score.adjust.reopen',
      targetType: 'class',
      targetId: cls.id.toString(),
      params: { class: className(cls), year: cls.schoolYear.name, days: input.days },
      ok: true,
      ip,
    });
    return reopenDto(row);
  }

  // Các lần mở lại còn hiệu lực (BGH xem ở trang Duyệt điều chỉnh điểm).
  async reopens(actor: AuthUser): Promise<AdjustmentReopenDto[]> {
    assertPermission(actor, 'assessment:manage');
    const rows = await this.prisma.editReopen.findMany({
      where: { kind: 'ADJUSTMENT', until: { gt: new Date() } },
      include: { class: { include: { grade: true, schoolYear: true } }, opener: { select: { fullName: true } } },
      orderBy: { until: 'desc' },
    });
    return rows.map(reopenDto);
  }

  // ───────────── Nội bộ ─────────────

  private desired(gradingType: GradingType, input: CreateAdjustmentInput, studentCode: string): DesiredScore {
    const parsed = desiredFromInput(gradingType, input);
    if (!parsed.ok) throw new BadRequestException(`${studentCode}: ${parsed.error}`);
    return parsed.desired;
  }

  private async withClass(rows: StoredRow[]): Promise<AdjustmentRow[]> {
    const classes = await adjustmentClasses(this.prisma, rows);
    return rows.flatMap((r) => (classes.has(r.id.toString()) ? [{ ...r, class: classes.get(r.id.toString())! }] : []));
  }

  private async pendingOrThrow(id: bigint) {
    const adj = await this.prisma.scoreAdjustment.findUnique({ where: { id } });
    if (!adj) throw new NotFoundException('Đề nghị điều chỉnh không tồn tại');
    if (adj.status !== 'PENDING') throw new ConflictException('Đề nghị đã được xử lý');
    return adj;
  }

  private async finish(actor: AuthUser, id: bigint, action: string, ip: string | undefined, verb: string): Promise<ScoreAdjustmentDto> {
    const row = (await this.withClass([await this.prisma.scoreAdjustment.findUniqueOrThrow({ where: { id }, include: INCLUDE })]))[0]!;
    await this.record(actor, action, row, ip);
    // Báo giáo viên trong cổng (kênh web, không qua Telegram), không kèm giá trị điểm.
    await this.notifications.notify(
      [
        {
          userId: row.requestedBy,
          title: `Đề nghị điều chỉnh điểm ${verb}`,
          body: `Đợt ${row.assessment.code}, lớp ${className(row.class)}, học sinh ${row.student.studentProfile?.studentCode ?? ''}${row.reviewNote ? `. Ghi chú: ${row.reviewNote}` : ''}`,
        },
      ],
      'web',
    );
    return this.toDto(row);
  }

  private async notifyManagers(row: AdjustmentRow): Promise<void> {
    const managers = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', roles: { some: { role: { permissions: { some: { permission: { code: 'assessment:manage' } } } } } } },
      select: { id: true },
    });
    await this.notifications.notify(
      managers.map((m) => ({
        userId: m.id,
        title: 'Có đề nghị điều chỉnh điểm chờ duyệt',
        body: `${row.requester.fullName} đề nghị điều chỉnh điểm đợt ${row.assessment.code}, lớp ${className(row.class)}.`,
      })),
      'web',
    );
  }

  private record(actor: AuthUser, action: string, row: AdjustmentRow, ip: string | undefined) {
    return this.audit.record({
      userId: actor.id,
      channel: 'web',
      action,
      targetType: 'score_adjustment',
      targetId: row.id.toString(),
      params: { code: row.assessment.code, class: className(row.class), student: row.student.studentProfile?.studentCode ?? null },
      ok: true,
      ip,
    });
  }

  private toDto(r: AdjustmentRow): ScoreAdjustmentDto {
    return {
      id: r.id.toString(),
      status: r.status,
      assessmentId: r.assessmentId.toString(),
      assessmentCode: r.assessment.code,
      assessmentType: r.assessment.type,
      subjectName: r.assessment.subject.name,
      semesterName: semesterName(r.assessment.semester),
      classId: r.class.id.toString(),
      className: className(r.class),
      studentId: r.studentId.toString(),
      studentCode: r.student.studentProfile?.studentCode ?? '',
      studentName: r.student.fullName,
      oldValue: text(r.oldValue),
      oldVerdict: r.oldVerdict,
      oldStatus: r.oldStatus,
      newValue: text(r.newValue),
      newVerdict: r.newVerdict,
      newStatus: r.newStatus,
      newNote: r.newNote,
      reason: r.reason,
      requestedById: r.requestedBy.toString(),
      requestedByName: r.requester.fullName,
      requestedAt: r.requestedAt.toISOString(),
      reviewedByName: r.reviewer?.fullName ?? null,
      reviewedAt: r.reviewedAt?.toISOString() ?? null,
      reviewNote: r.reviewNote,
    };
  }
}

function reopenDto(r: {
  id: bigint;
  classId: bigint;
  reason: string;
  until: Date;
  openedAt: Date;
  class: ClassNameParts & { schoolYear: { name: string } };
  opener: { fullName: string };
}): AdjustmentReopenDto {
  return {
    id: r.id.toString(),
    classId: r.classId.toString(),
    className: className(r.class),
    schoolYearName: r.class.schoolYear.name,
    reason: r.reason,
    until: r.until.toISOString(),
    openedAt: r.openedAt.toISOString(),
    openedByName: r.opener.fullName,
  };
}
