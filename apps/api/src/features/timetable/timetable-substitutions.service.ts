import { BadRequestException, ConflictException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import {
  TIMETABLE_DAY_NAMES,
  type AbsenceSession,
  type AbsentLessonDto,
  type PeriodSession,
  type SubstituteCandidateDto,
  type SubstitutionStatsDto,
  type TeacherAbsenceDto,
  type TimetableSubstitutionDto,
} from '@pvh/shared';
import ExcelJS from 'exceljs';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { defang } from '../../common/utils/defang.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { stripHtml } from '../../common/utils/sanitize-content.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { activeEnrollmentWhere } from '../academic/enrollment.js';
import { activeTeacherWhere } from '../academic/teacher.js';
import { assertYearOpen } from '../academic/school-year-guard.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import { contentMark, NotificationsService } from '../notifications/notifications.service.js';
import { safeCell } from '../roster/excel.js';
import type { AbsenceInput, AbsentLessonsQuery, RangeQuery, SubstitutionItem } from './dto/timetable-smart.dto.js';
import { absentAt, applySubstitutions, busyAt, freePeriodsText, rankCandidates, type AbsenceLike, type DaySub } from './substitution-rules.js';
import { addDays, isoDay, vnToday } from './timetable-dates.js';
import { TimetableService } from './timetable.service.js';
import type { ViewSlotDto } from '@pvh/shared';
import { semesterContaining } from '../academic/semester.js';
import { CLASS_NAME_SELECT, className } from '../academic/class-name.js';
import { lessonTeachers } from '../teaching/lesson-teachers.js';
import { loadSlots, type SlotRow } from './slots.js';

const MAX_RANGE_DAYS = 31;
const CANDIDATES_SHOWN = 8;
const toDate = (d: string) => new Date(`${d}T00:00:00Z`);
const dayText = (d: Date) => d.toISOString().slice(0, 10);
const vnDate = (d: string) => d.split('-').reverse().join('/');
const where = (date: string, period: number) => `${TIMETABLE_DAY_NAMES[isoDay(date)] ?? ''} ${vnDate(date)} tiết ${period}`;

const SUB_INCLUDE = {
  class: { select: { ...CLASS_NAME_SELECT, schoolYearId: true } },
  subject: { select: { name: true } },
  substitute: { select: { user: { select: { fullName: true } } } },
} satisfies Prisma.TimetableSubstitutionInclude;
type StoredSub = Prisma.TimetableSubstitutionGetPayload<{ include: typeof SUB_INCLUDE }>;
// Giáo viên của tiết gốc suy từ phân công lớp–môn ở học kỳ chứa ngày dạy thay.
interface Original {
  originalTeacherId: bigint;
  original: { user: { fullName: string } };
}
type SubRow = StoredSub & Original;

type Meta = { channel?: AuditChannel; ip?: string; deferStudentNotices?: boolean };

// Một tiết dạy thay đã kiểm (chưa ghi).
interface CheckedItem {
  item: SubstitutionItem;
  slot: SlotRow;
  versionId: bigint;
  substituteName: string | null;
  warnings: string[];
}

// Bước 40 – giáo viên nghỉ và dạy thay theo NGÀY. Áp lên bản thời khoá biểu đang hiệu lực khi xem lịch ngày (mẫu tuần
// không đổi), không đổi teaching_assignments nên không cấp quyền điểm. Quyền: xem `timetable:read`, ghi `timetable:manage`
// (chỉ BGH). Người đang nghỉ (teacher_absences) không bao giờ được chọn dạy thay.
@Injectable()
export class TimetableSubstitutionsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly timetable: TimetableService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    this.timetable.onPublished((actor, versionId, effectiveDate) => this.reportAffected(actor, versionId, effectiveDate));
  }

  // ───────────── Giáo viên nghỉ ─────────────

  async listAbsences(actor: AuthUser, query: RangeQuery): Promise<TeacherAbsenceDto[]> {
    assertPermission(actor, 'timetable:read');
    const rows = await this.prisma.teacherAbsence.findMany({
      where: {
        cancelledAt: null,
        fromDate: { lte: toDate(query.to) },
        toDate: { gte: toDate(query.from) },
        teacherId: query.teacherId ? parseId(query.teacherId) : undefined,
      },
      include: { teacher: { select: { user: { select: { fullName: true } } } } },
      orderBy: [{ fromDate: 'asc' }, { id: 'asc' }],
    });
    return rows.map(toAbsenceDto);
  }

  async createAbsence(actor: AuthUser, input: AbsenceInput, meta: Meta = {}): Promise<TeacherAbsenceDto> {
    assertPermission(actor, 'timetable:manage');
    const teacher = await this.teacherOrThrow(input.teacherId);
    await this.assertDatesOpen(input.fromDate, input.toDate);
    const row = await this.prisma.teacherAbsence.create({
      data: {
        teacherId: teacher.id,
        fromDate: toDate(input.fromDate),
        toDate: toDate(input.toDate),
        session: input.session,
        reason: input.reason ? stripHtml(input.reason).trim() || null : null,
        createdBy: BigInt(actor.id),
      },
      include: { teacher: { select: { user: { select: { fullName: true } } } } },
    });
    await this.record(actor, 'timetable.absence', 'teacher_absence', row.id, meta, {
      teacher: teacher.fullName,
      from: input.fromDate,
      to: input.toDate,
      session: input.session,
    });
    return toAbsenceDto(row);
  }

  // Kiểm một lịch nghỉ mà không ghi (bước record_absence trong kế hoạch của Trợ lý AI). Trả họ tên giáo viên.
  async previewAbsence(actor: AuthUser, input: AbsenceInput): Promise<string> {
    assertPermission(actor, 'timetable:manage');
    if (input.fromDate > input.toDate) throw new BadRequestException('Ngày kết thúc phải từ ngày bắt đầu trở đi');
    const teacher = await this.teacherOrThrow(input.teacherId);
    await this.assertDatesOpen(input.fromDate, input.toDate);
    return teacher.fullName;
  }

  async cancelAbsence(actor: AuthUser, id: string, meta: Meta = {}): Promise<void> {
    assertPermission(actor, 'timetable:manage');
    const row = await this.prisma.teacherAbsence.findUnique({ where: { id: parseId(id) } });
    if (!row || row.cancelledAt) throw new NotFoundException('Không tìm thấy lịch nghỉ');
    await this.prisma.teacherAbsence.update({ where: { id: row.id }, data: { cancelledAt: new Date() } });
    await this.record(actor, 'timetable.absence_cancel', 'teacher_absence', row.id, meta, {});
  }

  // ───────────── Tiết của giáo viên nghỉ và người rảnh ─────────────

  // Các tiết của giáo viên trong khoảng ngày (đúng buổi nghỉ), mỗi tiết kèm người rảnh đã xếp hạng và dạy thay đã có.
  async absentLessons(actor: AuthUser, query: AbsentLessonsQuery, extraAbsences: AbsenceLike[] = []): Promise<AbsentLessonDto[]> {
    assertPermission(actor, 'timetable:read');
    const teacher = await this.teacherOrThrow(query.teacherId);
    const days = rangeDays(query.from, query.to);
    const frame = await this.timetable.getFrame();
    const out: AbsentLessonDto[] = [];
    for (const date of days) {
      const { slots } = await this.timetable.slotsOn(date, { teacherId: teacher.id });
      for (const slot of slots) {
        const session = sessionOf(frame, slot.period);
        if (query.session !== 'FULL_DAY' && session !== query.session) continue;
        const existing = await this.prisma.timetableSubstitution.findFirst({
          where: { date: toDate(date), period: slot.period, classId: slot.classId, cancelledAt: null },
          include: SUB_INCLUDE,
        });
        out.push({
          date,
          day: isoDay(date),
          period: slot.period,
          classId: slot.classId.toString(),
          className: className(slot.class),
          assignmentId: slot.assignmentId.toString(),
          subjectName: slot.subject.name,
          originalTeacherId: teacher.id.toString(),
          originalTeacherName: teacher.fullName,
          existing: existing ? this.toDto((await this.withOriginals([existing]))[0]!, false) : null,
          candidates: (await this.candidates(date, slot, session, extraAbsences)).slice(0, CANDIDATES_SHOWN),
        });
      }
    }
    return out;
  }

  // Người rảnh dạy thay một tiết: giáo viên đang hoạt động, không nghỉ buổi đó, không có tiết của mình (trừ khi tiết đó đã có
  // người khác dạy thay), không đang dạy thay lớp khác. Ưu tiên cùng môn, cùng tổ, ít tiết dạy thay trong tháng.
  private async candidates(date: string, slot: SlotRow, session: PeriodSession, extraAbsences: AbsenceLike[]): Promise<SubstituteCandidateDto[]> {
    const [teachers, daySlots, daySubs, absences, monthCounts, unavailable] = await Promise.all([
      this.prisma.user.findMany({
        where: activeTeacherWhere({ status: 'ACTIVE', id: { not: slot.teacherId } }),
        select: {
          id: true,
          fullName: true,
          teacherProfile: { select: { departmentId: true, department: { select: { name: true } }, teachingAssignments: { where: { subjectId: slot.subjectId }, select: { id: true }, take: 1 } } },
        },
      }),
      this.timetable.slotsOn(date, { period: slot.period }),
      this.prisma.timetableSubstitution.findMany({ where: { date: toDate(date), period: slot.period, cancelledAt: null }, include: SUB_INCLUDE }).then((rows) => this.withOriginals(rows)),
      this.absencesOn(date),
      this.monthCounts(date),
      this.prisma.teacherUnavailability.findMany({ where: { day: isoDay(date), period: slot.period } }),
    ]);
    const originalDept = (
      await this.prisma.teacherProfile.findUnique({ where: { userId: slot.teacherId }, select: { departmentId: true } })
    )?.departmentId;
    const allAbsences = [...absences, ...extraAbsences];
    const subs = daySubs.map((s) => ({
      period: s.period,
      classId: s.classId.toString(),
      originalTeacherId: s.originalTeacherId.toString(),
      substituteTeacherId: s.substituteTeacherId?.toString() ?? null,
    }));
    const list: SubstituteCandidateDto[] = [];
    for (const t of teachers) {
      const tid = t.id.toString();
      const own = daySlots.slots.filter((s) => s.teacherId === t.id).map((s) => ({ period: s.period, classId: s.classId.toString() }));
      if (busyAt(tid, slot.period, own, subs, absentAt(allAbsences, tid, date, session))) continue;
      list.push({
        teacherId: tid,
        teacherName: t.fullName,
        departmentName: t.teacherProfile?.department?.name ?? null,
        sameSubject: !!t.teacherProfile?.teachingAssignments.length,
        sameDepartment: !!originalDept && t.teacherProfile?.departmentId === originalDept,
        monthCount: monthCounts.get(tid) ?? 0,
        declaredBusy: unavailable.some((u) => u.teacherId === t.id),
      });
    }
    return rankCandidates(list);
  }

  // ───────────── Dạy thay ─────────────

  async list(actor: AuthUser, query: RangeQuery): Promise<TimetableSubstitutionDto[]> {
    assertPermission(actor, 'timetable:read');
    const teacher = query.teacherId ? parseId(query.teacherId) : undefined;
    const all = await this.prisma.timetableSubstitution.findMany({
      where: { cancelledAt: null, date: { gte: toDate(query.from), lte: toDate(query.to) } },
      include: SUB_INCLUDE,
      orderBy: [{ date: 'asc' }, { period: 'asc' }],
    });
    const rows = (await this.withOriginals(all)).filter((r) => !teacher || r.originalTeacherId === teacher || r.substituteTeacherId === teacher).slice(0, 500);
    const stale = await this.staleIds(rows);
    return rows.map((r) => this.toDto(r, stale.has(r.id)));
  }

  // Kiểm một tiết dạy thay mà KHÔNG ghi (bước trong kế hoạch của Trợ lý AI dùng hàm này). `pendingAbsences`: lịch nghỉ sẽ
  // được tạo ở các bước trước của cùng kế hoạch.
  async previewItem(
    actor: AuthUser,
    item: SubstitutionItem,
    opts: { pendingAbsences?: AbsenceLike[]; pendingItems?: SubstitutionItem[] } = {},
  ): Promise<{ description: string; warnings: string[] }> {
    assertPermission(actor, 'timetable:manage');
    const checked = await this.check(item, opts.pendingAbsences ?? [], opts.pendingItems ?? []);
    const who = checked.substituteName ? `${checked.substituteName} dạy thay` : 'để TIẾT TRỐNG (lớp tự học, báo học sinh)';
    return {
      description: `${where(item.date, item.period)} lớp ${className(checked.slot.class)} (${checked.slot.subject.name}) của ${checked.slot.teacher.user.fullName}: ${who}`,
      warnings: checked.warnings,
    };
  }

  // Ghi một đợt dạy thay (tất cả hoặc không). Người dạy thay đã khai bận tiết đó cần `confirmUnavailable`.
  async create(
    actor: AuthUser,
    input: { items: SubstitutionItem[]; confirmUnavailable?: boolean },
    meta: Meta = {},
  ): Promise<TimetableSubstitutionDto[]> {
    assertPermission(actor, 'timetable:manage');
    const checked: CheckedItem[] = [];
    for (const [i, item] of input.items.entries()) checked.push(await this.check(item, [], input.items.slice(0, i)));
    const warnings = checked.flatMap((c) => c.warnings);
    if (warnings.length > 0 && !input.confirmUnavailable) {
      throw new ConflictException(`${warnings.join('; ')}. Gửi confirmUnavailable=true để xác nhận.`);
    }
    let rows: SubRow[];
    try {
      const saved = await this.prisma.$transaction(async (tx) => {
        const out: StoredSub[] = [];
        for (const c of checked) {
          const absence = await tx.teacherAbsence.findFirst({
            where: { teacherId: c.slot.teacherId, cancelledAt: null, fromDate: { lte: toDate(c.item.date) }, toDate: { gte: toDate(c.item.date) } },
            select: { id: true },
          });
          out.push(
            await tx.timetableSubstitution.create({
              data: {
                date: toDate(c.item.date),
                period: c.item.period,
                classId: c.slot.classId,
                subjectId: c.slot.subjectId,
                substituteTeacherId: c.item.substituteTeacherId ? BigInt(c.item.substituteTeacherId) : null,
                absenceId: absence?.id ?? null,
                reason: c.item.reason ? stripHtml(c.item.reason).trim() || null : null,
                createdBy: BigInt(actor.id),
              },
              include: SUB_INCLUDE,
            }),
          );
        }
        return out;
      });
      rows = await this.withOriginals(saved);
    } catch (err) {
      throw isUniqueViolation(err) ? new ConflictException('Tiết này vừa được ghi dạy thay hoặc người dạy thay vừa được xếp tiết khác, hãy tải lại') : err;
    }
    await this.record(actor, 'timetable.substitute', 'timetable_substitution', rows[0]?.id ?? null, meta, {
      count: rows.length,
      empty: rows.filter((r) => !r.substituteTeacherId).length,
      dates: [...new Set(rows.map((r) => dayText(r.date)))],
      ...(warnings.length ? { overrideUnavailable: warnings.length } : {}),
    });
    await this.notifyCreated(rows, !meta.deferStudentNotices);
    return rows.map((r) => this.toDto(r, false));
  }

  // Kế hoạch nhiều bước của Trợ lý AI ghi từng tiết một: báo học sinh tiết trống MỘT lần sau cùng (gom theo lớp–ngày).
  async notifyFreeLater(rows: readonly TimetableSubstitutionDto[]): Promise<void> {
    const today = vnToday();
    const keys = new Map<string, string>();
    for (const r of rows) if (!r.substituteTeacherId && r.date >= today) keys.set(`${r.classId}:${r.date}`, r.id);
    for (const id of keys.values()) {
      const sample = await this.prisma.timetableSubstitution.findUnique({ where: { id: BigInt(id) }, include: SUB_INCLUDE });
      if (sample && !sample.cancelledAt) await this.notifyFree(sample);
    }
  }

  // Đổi người dạy thay (hoặc để trống / bù tiết trống).
  async update(actor: AuthUser, id: string, input: { substituteTeacherId: string | null; confirmUnavailable?: boolean }, meta: Meta = {}) {
    assertPermission(actor, 'timetable:manage');
    const row = await this.subOrThrow(id);
    const date = dayText(row.date);
    const item: SubstitutionItem = { date, period: row.period, classId: row.classId.toString(), substituteTeacherId: input.substituteTeacherId, reason: row.reason };
    const checked = await this.check(item, [], [], row.id);
    if (checked.warnings.length > 0 && !input.confirmUnavailable) {
      throw new ConflictException(`${checked.warnings.join('; ')}. Gửi confirmUnavailable=true để xác nhận.`);
    }
    let updated: SubRow;
    try {
      const saved = await this.prisma.timetableSubstitution.update({
        where: { id: row.id },
        data: { substituteTeacherId: input.substituteTeacherId ? BigInt(input.substituteTeacherId) : null },
        include: SUB_INCLUDE,
      });
      updated = { ...saved, originalTeacherId: row.originalTeacherId, original: row.original };
    } catch (err) {
      throw isUniqueViolation(err) ? new ConflictException('Người dạy thay vừa được xếp tiết khác cùng lúc, hãy tải lại') : err;
    }
    await this.record(actor, 'timetable.substitute_update', 'timetable_substitution', row.id, meta, { date, period: row.period, filled: !!updated.substituteTeacherId });
    if (date >= vnToday()) {
      const changes: NotificationLine[] = [];
      if (row.substituteTeacherId && row.substituteTeacherId !== updated.substituteTeacherId) {
        changes.push({ userId: row.substituteTeacherId, title: 'Huỷ tiết dạy thay', body: `Bạn không còn dạy thay ${where(date, row.period)} lớp ${className(row.class)}.` });
      }
      if (updated.substituteTeacherId && row.substituteTeacherId !== updated.substituteTeacherId) {
        changes.push(substituteLine(updated));
      }
      changes.push({
        userId: row.originalTeacherId,
        title: 'Thay đổi dạy thay',
        body: `${where(date, row.period)} lớp ${className(row.class)}: ${updated.substitute ? `${updated.substitute.user.fullName} dạy thay` : 'để tiết trống'}.`,
      });
      await this.notifyTeachers(changes, row.id);
      // Tiết trống được bù: báo học sinh (một lần mỗi lớp mỗi ngày).
      if (!row.substituteTeacherId && updated.substituteTeacherId) await this.notifyFilled(updated);
    }
    return this.toDto(updated, false);
  }

  async cancel(actor: AuthUser, id: string, meta: Meta = {}): Promise<void> {
    assertPermission(actor, 'timetable:manage');
    const row = await this.subOrThrow(id);
    await this.prisma.timetableSubstitution.update({
      where: { id: row.id },
      data: { cancelledAt: new Date(), cancelledBy: BigInt(actor.id) },
    });
    const date = dayText(row.date);
    await this.record(actor, 'timetable.substitute_cancel', 'timetable_substitution', row.id, meta, { date, period: row.period });
    if (date >= vnToday()) {
      const lines: NotificationLine[] = [
        { userId: row.originalTeacherId, title: 'Huỷ dạy thay', body: `${where(date, row.period)} lớp ${className(row.class)}: huỷ dạy thay, bạn dạy như lịch.` },
      ];
      if (row.substituteTeacherId) {
        lines.push({ userId: row.substituteTeacherId, title: 'Huỷ tiết dạy thay', body: `Bạn không còn dạy thay ${where(date, row.period)} lớp ${className(row.class)}.` });
      }
      await this.notifyTeachers(lines, row.id);
    }
  }

  // ───────────── Thống kê, xuất Excel ─────────────

  // Chỉ đếm tiết ACTIVE, có người dạy thay, ngày đã qua (để tính công).
  async stats(actor: AuthUser, month: string): Promise<SubstitutionStatsDto> {
    assertPermission(actor, 'timetable:read');
    const rows = await this.countedRows(month);
    const by = new Map<string, SubstitutionStatsDto['teachers'][number]>();
    for (const r of rows) {
      const id = r.substituteTeacherId!.toString();
      const entry = by.get(id) ?? { teacherId: id, teacherName: r.substitute!.user.fullName, departmentName: r.substitute!.department?.name ?? null, count: 0 };
      entry.count++;
      by.set(id, entry);
    }
    return { month, teachers: [...by.values()].sort((a, b) => b.count - a.count || a.teacherName.localeCompare(b.teacherName, 'vi')) };
  }

  async exportWorkbook(actor: AuthUser, month: string): Promise<Buffer> {
    const stats = await this.stats(actor, month);
    const rows = await this.countedRows(month);
    const wb = new ExcelJS.Workbook();
    const sum = wb.addWorksheet('Tổng hợp');
    sum.addRow([`Số tiết dạy thay tháng ${month.slice(5)}/${month.slice(0, 4)} (chỉ tiết đã dạy, có người dạy thay)`]);
    sum.addRow(['Giáo viên', 'Tổ', 'Số tiết']);
    for (const t of stats.teachers) sum.addRow([safeCell(t.teacherName), safeCell(t.departmentName ?? ''), t.count]);
    const detail = wb.addWorksheet('Chi tiết');
    detail.addRow(['Ngày', 'Tiết', 'Lớp', 'Môn', 'Giáo viên dạy thay', 'Giáo viên gốc', 'Lý do']);
    for (const r of rows) {
      detail.addRow([
        vnDate(dayText(r.date)),
        r.period,
        safeCell(className(r.class)),
        safeCell(r.subject.name),
        safeCell(r.substitute!.user.fullName),
        safeCell(r.original.user.fullName),
        safeCell(r.reason ?? ''),
      ]);
    }
    for (const ws of [sum, detail]) ws.columns.forEach((c) => (c.width = 22));
    return Buffer.from(await wb.xlsx.writeBuffer());
  }

  // ───────────── Dùng cho lịch xem theo ngày ─────────────

  // Áp dạy thay của ngày `date` (bản đang hiệu lực `versionId`) lên các tiết của lớp/giáo viên. Tiết dạy thay có tiết gốc
  // không còn trong bản này (đổi phiên bản, đổi phân công) thì không áp.
  async applyToDay(
    date: string,
    versionId: bigint,
    scope: { kind: 'class'; classId: bigint } | { kind: 'teacher'; teacherId: bigint },
    slots: (ViewSlotDto & { classId?: string })[],
  ): Promise<ViewSlotDto[]> {
    const all = await this.prisma.timetableSubstitution.findMany({
      where: { date: toDate(date), cancelledAt: null, classId: scope.kind === 'class' ? scope.classId : undefined },
      include: SUB_INCLUDE,
    });
    const rows = (await this.withOriginals(all)).filter((r) => scope.kind === 'class' || r.originalTeacherId === scope.teacherId || r.substituteTeacherId === scope.teacherId);
    if (rows.length === 0) return slots.map(({ classId: _c, ...s }) => s);
    const origin = await loadSlots(this.prisma, versionId, { day: isoDay(date) });
    const subs: DaySub[] = [];
    for (const r of rows) {
      const o = origin.find((x) => x.classId === r.classId && x.period === r.period);
      if (!matches(o, r)) continue;
      subs.push({
        period: r.period,
        classId: r.classId.toString(),
        className: className(r.class),
        subjectName: r.subject.name,
        originalTeacherId: r.originalTeacherId.toString(),
        originalTeacherName: r.original.user.fullName,
        substituteTeacherId: r.substituteTeacherId?.toString() ?? null,
        substituteTeacherName: r.substitute?.user.fullName ?? null,
        roomName: o!.room?.name ?? null,
      });
    }
    return applySubstitutions(
      slots,
      subs,
      scope.kind === 'class' ? { kind: 'class', classId: scope.classId.toString() } : { kind: 'teacher', teacherId: scope.teacherId.toString() },
    );
  }

  // ───────────── Nội bộ ─────────────

  // Kiểm một tiết dạy thay: ngày trong học kỳ của bản đang hiệu lực, năm học còn mở, lớp có tiết đó; người dạy thay là giáo
  // viên đang hoạt động, không nghỉ buổi đó, không trùng tiết của chính mình (trừ khi tiết đó đã có người dạy thay), không
  // đang dạy thay lớp khác. Tiết bận đã khai chỉ là cảnh báo.
  private async check(item: SubstitutionItem, pendingAbsences: AbsenceLike[], earlier: SubstitutionItem[], ignoreId?: bigint): Promise<CheckedItem> {
    const classId = parseId(item.classId);
    const { version, slots } = await this.timetable.slotsOn(item.date, { classId, period: item.period });
    if (!version) throw new BadRequestException(`Ngày ${vnDate(item.date)} chưa có thời khoá biểu đang hiệu lực (hoặc không thuộc học kỳ nào)`);
    await assertYearOpen(this.prisma, version.schoolYearId);
    const slot = slots[0];
    if (!slot) throw new BadRequestException(`${where(item.date, item.period)}: lớp không có tiết này trong thời khoá biểu đang hiệu lực`);
    if (isoDay(item.date) === 7) throw new BadRequestException('Chủ nhật không có tiết học');

    if (earlier.some((e) => e.date === item.date && e.period === item.period && e.classId === item.classId)) {
      throw new ConflictException(`${where(item.date, item.period)} lớp ${className(slot.class)} bị ghi hai lần trong cùng đợt`);
    }
    const existing = await this.prisma.timetableSubstitution.findFirst({
      where: { date: toDate(item.date), period: item.period, classId, cancelledAt: null, ...(ignoreId ? { id: { not: ignoreId } } : {}) },
    });
    if (existing) throw new ConflictException(`${where(item.date, item.period)} lớp ${className(slot.class)} đã có dạy thay; hãy sửa hoặc huỷ bản đó`);

    if (!item.substituteTeacherId) return { item, slot, versionId: version.id, substituteName: null, warnings: [] };
    const sub = await this.teacherOrThrow(item.substituteTeacherId);
    if (sub.id === slot.teacherId) throw new BadRequestException('Người dạy thay phải khác giáo viên của tiết');
    const frame = await this.timetable.getFrame();
    const session = sessionOf(frame, item.period);
    const absences = [...(await this.absencesOn(item.date)), ...pendingAbsences];
    if (absentAt(absences, sub.id.toString(), item.date, session)) {
      throw new ConflictException(`${sub.fullName} đang nghỉ ${session === 'MORNING' ? 'buổi sáng' : 'buổi chiều'} ngày ${vnDate(item.date)}, không dạy thay được`);
    }
    if (earlier.some((e) => e.date === item.date && e.period === item.period && e.substituteTeacherId === item.substituteTeacherId)) {
      throw new ConflictException(`${sub.fullName} bị xếp dạy thay hai lớp cùng ${where(item.date, item.period)}`);
    }
    const [own, daySubs] = await Promise.all([
      this.timetable.slotsOn(item.date, { teacherId: sub.id, period: item.period }),
      this.prisma.timetableSubstitution.findMany({
        where: { date: toDate(item.date), period: item.period, cancelledAt: null, ...(ignoreId ? { id: { not: ignoreId } } : {}) },
        include: SUB_INCLUDE,
      }).then((rows) => this.withOriginals(rows)),
    ]);
    const taking = daySubs.find((s) => s.substituteTeacherId === sub.id);
    if (taking) throw new ConflictException(`${sub.fullName} đang dạy thay lớp ${className(taking.class)} ${where(item.date, item.period)}`);
    const subsLike = daySubs.map((s) => ({
      period: s.period,
      classId: s.classId.toString(),
      originalTeacherId: s.originalTeacherId.toString(),
      substituteTeacherId: s.substituteTeacherId?.toString() ?? null,
    }));
    const ownLike = own.slots.map((s) => ({ period: s.period, classId: s.classId.toString() }));
    if (busyAt(sub.id.toString(), item.period, ownLike, subsLike, false)) {
      const busy = own.slots[0]!;
      throw new ConflictException(`${sub.fullName} đang dạy lớp ${className(busy.class)} (${busy.subject.name}) ${where(item.date, item.period)}`);
    }
    const warnings: string[] = [];
    if (await this.prisma.teacherUnavailability.findFirst({ where: { teacherId: sub.id, day: isoDay(item.date), period: item.period } })) {
      warnings.push(`${sub.fullName} đã khai bận ${where(item.date, item.period)}`);
    }
    return { item, slot, versionId: version.id, substituteName: sub.fullName, warnings };
  }

  private async withOriginals<T extends StoredSub>(rows: T[]): Promise<(T & Original)[]> {
    if (rows.length === 0) return [];
    const semesters = await this.prisma.semester.findMany({ where: { schoolYearId: { in: [...new Set(rows.map((r) => r.class.schoolYearId))] } } });
    const lessons = rows.map((r) => ({
      classId: r.classId,
      subjectId: r.subjectId,
      semesterId: semesters.find((s) => s.schoolYearId === r.class.schoolYearId && s.startDate <= r.date && s.endDate >= r.date)?.id ?? 0n,
    }));
    const teacherOf = await lessonTeachers(this.prisma, lessons);
    return rows.flatMap((r, i) => {
      const t = teacherOf(lessons[i]!);
      return t ? [{ ...r, originalTeacherId: t.teacherId, original: t.teacher }] : [];
    });
  }

  private async teacherOrThrow(id: string) {
    const t = await this.prisma.user.findFirst({
      where: activeTeacherWhere({ id: parseId(id), status: 'ACTIVE' }),
      select: { id: true, fullName: true },
    });
    if (!t) throw new BadRequestException('Không tìm thấy giáo viên đang hoạt động');
    return t;
  }

  private async subOrThrow(id: string): Promise<SubRow> {
    const row = await this.prisma.timetableSubstitution.findUnique({ where: { id: parseId(id) }, include: SUB_INCLUDE });
    if (!row || row.cancelledAt) throw new NotFoundException('Không tìm thấy tiết dạy thay');
    const { version } = await this.timetable.slotsOn(dayText(row.date));
    if (version) await assertYearOpen(this.prisma, version.schoolYearId);
    return (await this.withOriginals([row]))[0]!;
  }

  // Ngày phải thuộc học kỳ có năm học còn mở (ngày đã qua vẫn ghi được để tính công).
  private async assertDatesOpen(from: string, to: string): Promise<void> {
    if (rangeDays(from, to).length > MAX_RANGE_DAYS) throw new BadRequestException(`Mỗi lần ghi tối đa ${MAX_RANGE_DAYS} ngày`);
    for (const d of [from, to]) {
      const semester = await semesterContaining(this.prisma, d);
      if (!semester) throw new BadRequestException(`Ngày ${vnDate(d)} không thuộc học kỳ nào`);
      await assertYearOpen(this.prisma, semester.schoolYearId);
    }
  }

  private async absencesOn(date: string): Promise<AbsenceLike[]> {
    const rows = await this.prisma.teacherAbsence.findMany({
      where: { cancelledAt: null, fromDate: { lte: toDate(date) }, toDate: { gte: toDate(date) } },
    });
    return rows.map((a) => ({ teacherId: a.teacherId.toString(), fromDate: dayText(a.fromDate), toDate: dayText(a.toDate), session: a.session as AbsenceSession }));
  }

  // Số tiết dạy thay trong tháng của ngày `date` theo người (để chia đều).
  private async monthCounts(date: string): Promise<Map<string, number>> {
    const start = `${date.slice(0, 7)}-01`;
    const end = addDays(addDays(start, 32).slice(0, 7) + '-01', -1);
    const rows = await this.prisma.timetableSubstitution.groupBy({
      by: ['substituteTeacherId'],
      where: { cancelledAt: null, substituteTeacherId: { not: null }, date: { gte: toDate(start), lte: toDate(end) } },
      _count: { _all: true },
    });
    return new Map(rows.map((r) => [r.substituteTeacherId!.toString(), r._count._all]));
  }

  private async countedRows(month: string) {
    const start = `${month}-01`;
    const end = addDays(addDays(start, 32).slice(0, 7) + '-01', -1);
    const today = vnToday();
    const last = end < today ? end : addDays(today, -1);
    const rows = await this.prisma.timetableSubstitution.findMany({
      where: { cancelledAt: null, substituteTeacherId: { not: null }, date: { gte: toDate(start), lte: toDate(last) } },
      include: { ...SUB_INCLUDE, substitute: { select: { user: { select: { fullName: true } }, department: { select: { name: true } } } } },
      orderBy: [{ date: 'asc' }, { period: 'asc' }],
    });
    return this.withOriginals(rows);
  }

  // Tiết dạy thay mà tiết gốc không còn trong bản đang hiệu lực của ngày đó.
  private async staleIds(rows: StoredSub[]): Promise<Set<bigint>> {
    const stale = new Set<bigint>();
    const byDate = new Map<string, StoredSub[]>();
    for (const r of rows) byDate.set(dayText(r.date), [...(byDate.get(dayText(r.date)) ?? []), r]);
    for (const [date, list] of byDate) {
      const { slots } = await this.timetable.slotsOn(date);
      for (const r of list) {
        const o = slots.find((s) => s.classId === r.classId && s.period === r.period);
        if (!matches(o, r)) stale.add(r.id);
      }
    }
    return stale;
  }

  // Công bố bản mới: báo BGH số tiết dạy thay (từ ngày hiệu lực trở đi) mà tiết gốc không còn khớp.
  private async reportAffected(actor: AuthUser, _versionId: bigint, effectiveDate: string): Promise<void> {
    const rows = await this.prisma.timetableSubstitution.findMany({
      where: { cancelledAt: null, date: { gte: toDate(effectiveDate) } },
      include: SUB_INCLUDE,
      take: 2000,
    });
    if (rows.length === 0) return;
    const stale = await this.staleIds(rows);
    if (stale.size === 0) return;
    const managers = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', roles: { some: { role: { permissions: { some: { permission: { code: 'timetable:manage' } } } } } } },
      select: { id: true },
    });
    const ids = new Set([...managers.map((m) => m.id.toString()), actor.id]);
    await this.notifications.notify(
      [...ids].map((userId) => ({
        userId,
        title: 'Dạy thay bị ảnh hưởng bởi thời khoá biểu mới',
        body: `Thời khoá biểu mới áp dụng từ ${vnDate(effectiveDate)}: ${stale.size} tiết dạy thay không còn khớp tiết gốc. Vào trang Dạy thay để huỷ hoặc tạo lại.`,
      })),
      'web',
      { category: 'substitution', ref: { type: 'timetable', id: _versionId }, mark: 'affected' },
    );
  }

  // Sau khi ghi: báo người dạy thay và giáo viên gốc (Telegram nếu đã liên kết, không thì web); báo học sinh tiết trống
  // (gom một thông báo mỗi lớp mỗi ngày). Ngày đã qua thì không báo.
  private async notifyCreated(rows: SubRow[], students = true): Promise<void> {
    const today = vnToday();
    const upcoming = rows.filter((r) => dayText(r.date) >= today);
    if (upcoming.length === 0) return;
    const lines: NotificationLine[] = [];
    const bySub = new Map<bigint, SubRow[]>();
    const byOriginal = new Map<bigint, SubRow[]>();
    for (const r of upcoming) {
      if (r.substituteTeacherId) bySub.set(r.substituteTeacherId, [...(bySub.get(r.substituteTeacherId) ?? []), r]);
      byOriginal.set(r.originalTeacherId, [...(byOriginal.get(r.originalTeacherId) ?? []), r]);
    }
    for (const [userId, list] of bySub) {
      lines.push({
        userId,
        title: 'Lịch dạy thay',
        body: `Bạn dạy thay: ${list.map((r) => `${where(dayText(r.date), r.period)} lớp ${className(r.class)} (${r.subject.name}) thay ${r.original.user.fullName}`).join('; ')}.`,
      });
    }
    for (const [userId, list] of byOriginal) {
      lines.push({
        userId,
        title: 'Tiết của bạn có người dạy thay',
        body: list.map((r) => `${where(dayText(r.date), r.period)} lớp ${className(r.class)}: ${r.substitute ? `${r.substitute.user.fullName} dạy thay` : 'để tiết trống'}`).join('; ') + '.',
      });
    }
    await this.notifyTeachers(lines, upcoming[0].id);
    if (!students) return;

    const free = new Map<string, SubRow[]>();
    for (const r of upcoming.filter((x) => !x.substituteTeacherId)) {
      const key = `${r.classId}:${dayText(r.date)}`;
      free.set(key, [...(free.get(key) ?? []), r]);
    }
    for (const list of free.values()) await this.notifyFree(list[0]!);
  }

  // Một thông báo tiết trống mỗi lớp mỗi ngày, liệt kê mọi tiết trống ACTIVE của ngày đó.
  private async notifyFree(sample: StoredSub): Promise<void> {
    if (!(await this.claimNotice(sample.classId, sample.date, 'FREE'))) return;
    const all = await this.prisma.timetableSubstitution.findMany({
      where: { classId: sample.classId, date: sample.date, cancelledAt: null, substituteTeacherId: null },
      include: SUB_INCLUDE,
    });
    const body = freePeriodsText(
      className(sample.class),
      vnDate(dayText(sample.date)),
      all.map((r) => ({ period: r.period, subjectName: r.subject.name })),
    );
    await this.notifyStudents(sample.classId, 'Tiết trống của lớp', body);
  }

  // Tiết trống đã được bù: báo học sinh một lần (mỗi lớp mỗi ngày), chỉ khi lớp đã được báo tiết trống.
  private async notifyFilled(row: SubRow): Promise<void> {
    const sent = await this.prisma.classDayNotice.findUnique({ where: { classId_date_kind: { classId: row.classId, date: row.date, kind: 'FREE' } } });
    if (!sent || !(await this.claimNotice(row.classId, row.date, 'FILLED'))) return;
    await this.notifyStudents(
      row.classId,
      'Tiết trống đã có giáo viên dạy',
      `Ngày ${vnDate(dayText(row.date))}, ${`tiết ${row.period} (${row.subject.name})`} của lớp ${className(row.class)} đã có giáo viên dạy thay. Các em học như bình thường.`,
    );
  }

  private async claimNotice(classId: bigint, date: Date, kind: 'FREE' | 'FILLED'): Promise<boolean> {
    try {
      await this.prisma.classDayNotice.create({ data: { classId, date, kind } });
      return true;
    } catch (err) {
      if (isUniqueViolation(err)) return false;
      throw err;
    }
  }

  private async notifyStudents(classId: bigint, title: string, body: string): Promise<void> {
    const students = await this.prisma.classEnrollment.findMany({ where: activeEnrollmentWhere({ classId }), select: { studentId: true } });
    await this.notifications.notify(students.map((s) => ({ userId: s.studentId, title, body: defang(body) })), 'web');
  }

  // Giáo viên: Telegram nếu đã liên kết, không thì hộp thông báo web. Bước 43: loại `substitution` (email cho người chưa liên
  // kết); mỗi dòng gửi riêng vì mốc chống trùng theo nội dung (cùng người, cùng chữ → một thư), nguồn là tiết dạy thay đầu.
  private async notifyTeachers(lines: NotificationLine[], refId?: bigint): Promise<void> {
    if (lines.length === 0) return;
    const users = await this.prisma.user.findMany({ where: { id: { in: lines.map((l) => BigInt(l.userId)) } }, select: { id: true, telegramChatId: true } });
    const linked = new Set(users.filter((u) => u.telegramChatId).map((u) => u.id.toString()));
    for (const l of lines) {
      const entry = { userId: l.userId, title: l.title, body: defang(l.body) };
      const options = refId ? { category: 'substitution' as const, ref: { type: 'substitution', id: refId }, mark: contentMark(l.title, l.body) } : undefined;
      await this.notifications.notify([entry], linked.has(l.userId.toString()) ? 'telegram' : 'web', options);
    }
  }

  private toDto(r: SubRow, stale: boolean): TimetableSubstitutionDto {
    return {
      id: r.id.toString(),
      date: dayText(r.date),
      period: r.period,
      classId: r.classId.toString(),
      className: className(r.class),
      subjectName: r.subject.name,
      originalTeacherId: r.originalTeacherId.toString(),
      originalTeacherName: r.original.user.fullName,
      substituteTeacherId: r.substituteTeacherId?.toString() ?? null,
      substituteTeacherName: r.substitute?.user.fullName ?? null,
      reason: r.reason,
      status: r.cancelledAt ? 'CANCELLED' : 'ACTIVE',
      stale,
      createdAt: r.createdAt.toISOString(),
    };
  }

  private record(actor: AuthUser, action: string, targetType: string, targetId: bigint | null, meta: Meta, params: Record<string, unknown>) {
    return this.audit.record({
      userId: actor.id,
      channel: meta.channel ?? 'web',
      action,
      targetType,
      targetId: targetId?.toString(),
      params,
      ok: true,
      ip: meta.ip,
    });
  }
}

// Tiết dạy thay còn khớp thời khoá biểu: lớp vẫn học đúng môn ở tiết đó và người dạy thay chưa thành giáo viên của môn.
const matches = (o: SlotRow | undefined, r: Pick<StoredSub, 'subjectId' | 'substituteTeacherId'>): o is SlotRow =>
  !!o && o.subjectId === r.subjectId && o.teacherId !== r.substituteTeacherId;

interface NotificationLine {
  userId: bigint | string;
  title: string;
  body: string;
}

const substituteLine = (r: SubRow): NotificationLine => ({
  userId: r.substituteTeacherId!,
  title: 'Lịch dạy thay',
  body: `Bạn dạy thay ${where(dayText(r.date), r.period)} lớp ${className(r.class)} (${r.subject.name}) thay ${r.original.user.fullName}.`,
});

function sessionOf(frame: { periods: { no: number; session: PeriodSession }[] }, period: number): PeriodSession {
  return frame.periods.find((p) => p.no === period)?.session ?? 'MORNING';
}

function rangeDays(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= MAX_RANGE_DAYS; d = addDays(d, 1)) if (isoDay(d) !== 7) out.push(d);
  return out;
}

function toAbsenceDto(a: Prisma.TeacherAbsenceGetPayload<{ include: { teacher: { select: { user: { select: { fullName: true } } } } } }>): TeacherAbsenceDto {
  return {
    id: a.id.toString(),
    teacherId: a.teacherId.toString(),
    teacherName: a.teacher.user.fullName,
    fromDate: dayText(a.fromDate),
    toDate: dayText(a.toDate),
    session: a.session,
    reason: a.reason,
    createdAt: a.createdAt.toISOString(),
    cancelled: !!a.cancelledAt,
  };
}
