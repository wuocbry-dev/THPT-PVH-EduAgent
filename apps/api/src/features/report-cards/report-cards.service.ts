import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  ackSentence,
  REPORT_ACK_COMMENT_MAX,
  REPORT_ACKS_PER_HOUR,
  REPORT_AUTHORITY_LINE_MAX,
  REPORT_COMMENT_MAX,
  REPORT_SENDS_PER_HOUR,
  regularGap,
  regularGapLine,
  type MyReportCardDto,
  type MyReportCardsDto,
  type ReportAckDto,
  type ReportCardDataDto,
  type ReportCardDto,
  type ReportClassDto,
  type ReportClassStudentDto,
  type ReportPeriodDto,
  type ReportPeriodListDto,
  type ReportProgressDto,
  type ReportSendResultDto,
  type ResultLevel,
  type ScoreVerdict,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { placementsAt, studyingAt } from '../academic/enrollment.js';
import { HOMEROOM_TEACHER_SELECT, homeroomProblemText } from '../academic/homeroom.js';
import { assertYearOpen, closedYearMessage, closedYearName } from '../academic/school-year-guard.js';
import { currentSemester } from '../academic/semester.js';
import { resolveViewYear } from '../academic/viewable-years.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { scoreAccess } from '../scores/score-access.js';
import { ScoreCalendarService } from '../scores/score-calendar.service.js';
import { pairKey, periodsPerWeekMap, regularCounts } from '../scores/score-periods.js';
import { ScoreViewsService } from '../scores/score-views.service.js';
import { byVietnameseName } from '../scores/scores.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { AckInput, CreatePeriodInput, MyListQuery, PeriodListQuery, SaveEntriesInput, SendInput, UpdatePeriodInput } from './dto/report-cards.dto.js';
import { buildReportCard, cardHash, cleanPlainText, type CardFact, type CardOfficial, type CardSubject } from './report-card-rules.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, CLASS_ORDER, className, type ClassNameParts } from '../academic/class-name.js';

const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (text: string) => new Date(`${text}T00:00:00Z`);
const vnDay = (text: string) => text.split('-').reverse().join('/');
const NOT_HOMEROOM = 'Bạn chỉ xem được phiếu liên lạc của lớp mình chủ nhiệm';
const ONLY_HOMEROOM_WRITES = 'Chỉ giáo viên chủ nhiệm của lớp nhập và gửi phiếu liên lạc';

const PERIOD_INCLUDE = { semester: true, schoolYear: true, _count: { select: { cards: true } } } satisfies Prisma.ReportPeriodInclude;
type PeriodRow = Prisma.ReportPeriodGetPayload<{ include: typeof PERIOD_INCLUDE }>;
type ClassRow = ClassNameParts & { id: bigint; schoolYearId: bigint; homeroomTeacherId: bigint | null; homeroomTeacher: { fullName: string; status: string; teacherProfile: unknown; roles: { role: { code: string } }[] } | null };
type Student = { id: bigint; code: string; fullName: string };
type CardRow = Prisma.ReportCardGetPayload<{ include: { ack: true } }>;

// Phiếu liên lạc (bước 53). Quyền đọc qua scoreAccess (chủ nhiệm lớp: HOMEROOM; BGH: PRINCIPAL chỉ xem; học sinh: SELF).
// Ghi: BGH tạo đợt (assessment:manage); GVCN nhập, gửi, nhắc; học sinh/cha mẹ xác nhận. Phiếu là bản chụp chỉ thêm.
// Thông báo chỉ kênh web, không kèm điểm; audit không bao giờ ghi điểm, mức xếp loại, nhận xét hay ý kiến.
@Injectable()
export class ReportCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly limits: RateLimitService,
    private readonly settings: SettingsService,
    private readonly views: ScoreViewsService,
    private readonly calendar: ScoreCalendarService,
  ) {}

  // ───────────── Đợt báo điểm ─────────────

  async listPeriods(actor: AuthUser, q: PeriodListQuery): Promise<ReportPeriodListDto> {
    this.assertStaffScoreRole(actor);
    const view = await resolveViewYear(this.prisma, actor, q.schoolYearId);
    const reader = can(actor, 'score:read:all');
    const year = view.year ? await this.prisma.schoolYear.findUnique({ where: { id: BigInt(view.year.id) }, include: { semesters: { orderBy: { number: 'asc' } } } }) : null;
    const homeroomClasses = year && can(actor, 'score:enter')
      ? await this.prisma.schoolClass.findMany({ where: { schoolYearId: year.id, homeroomTeacherId: BigInt(actor.id) }, orderBy: CLASS_ORDER, select: { id: true, ...CLASS_NAME_SELECT } })
      : [];
    if (!reader && homeroomClasses.length === 0) throw new ForbiddenException(NOT_HOMEROOM);
    const periods = year ? await this.prisma.reportPeriod.findMany({ where: { schoolYearId: year.id }, include: PERIOD_INCLUDE, orderBy: [{ toDate: 'desc' }, { id: 'desc' }] }) : [];
    const current = year?.isCurrent ? await currentSemester(this.prisma) : null;
    return {
      periods: periods.map((p) => this.periodDto(p)),
      canManage: can(actor, 'assessment:manage') && !view.year?.closed,
      semesters: (year?.semesters ?? []).map((s) => ({ id: s.id.toString(), name: semesterName(s), startDate: day(s.startDate), endDate: day(s.endDate) })),
      currentSemesterId: current?.id.toString() ?? year?.semesters.at(-1)?.id.toString() ?? null,
      homeroomClasses: homeroomClasses.map((c) => ({ id: c.id.toString(), name: className(c) })),
      yearClosed: !!view.year?.closed,
    };
  }

  async createPeriod(actor: AuthUser, input: CreatePeriodInput, ip?: string): Promise<ReportPeriodDto> {
    assertPermission(actor, 'assessment:manage');
    const semester = await this.prisma.semester.findUnique({ where: { id: parseId(input.semesterId) } });
    if (!semester) throw new BadRequestException('Học kỳ không tồn tại');
    await assertYearOpen(this.prisma, semester.schoolYearId);
    this.assertDates(semester, input.kind, input.fromDate, input.toDate);
    if (input.kind === 'TERM' && (await this.prisma.reportPeriod.count({ where: { semesterId: semester.id, kind: 'TERM' } })) > 0) {
      throw new ConflictException(`${semesterName(semester)} đã có đợt cuối kỳ`);
    }
    try {
      const row = await this.prisma.reportPeriod.create({
        data: {
          schoolYearId: semester.schoolYearId,
          semesterId: semester.id,
          name: input.name,
          kind: input.kind,
          fromDate: toDate(input.fromDate),
          toDate: toDate(input.toDate),
          sendDeadline: input.sendDeadline ? new Date(input.sendDeadline) : null,
          note: input.note || null,
          createdBy: BigInt(actor.id),
        },
        include: PERIOD_INCLUDE,
      });
      await this.record(actor, 'report_period.create', ip, row.id, { name: row.name, kind: row.kind, semester: semesterName(semester) });
      return this.periodDto(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(`${semesterName(semester)} đã có đợt "${input.name}" (hoặc đã có đợt cuối kỳ)`);
      throw err;
    }
  }

  async updatePeriod(actor: AuthUser, id: string, input: UpdatePeriodInput, ip?: string): Promise<ReportPeriodDto> {
    assertPermission(actor, 'assessment:manage');
    const period = await this.periodOrThrow(id);
    await assertYearOpen(this.prisma, period.schoolYearId);
    const sent = period._count.cards > 0;
    const datesTouched = (input.fromDate && input.fromDate !== day(period.fromDate)) || (input.toDate && input.toDate !== day(period.toDate));
    if (sent && datesTouched) throw new ConflictException('Đợt đã có phiếu gửi đi: chỉ sửa được tên, hạn gửi và ghi chú');
    const fromDate = input.fromDate ?? day(period.fromDate);
    const to = input.toDate ?? day(period.toDate);
    if (datesTouched) this.assertDates(period.semester, period.kind, fromDate, to);
    try {
      const row = await this.prisma.reportPeriod.update({
        where: { id: period.id },
        data: {
          name: input.name,
          fromDate: datesTouched ? toDate(fromDate) : undefined,
          toDate: datesTouched ? toDate(to) : undefined,
          sendDeadline: input.sendDeadline === undefined ? undefined : input.sendDeadline ? new Date(input.sendDeadline) : null,
          note: input.note === undefined ? undefined : input.note || null,
        },
        include: PERIOD_INCLUDE,
      });
      await this.record(actor, 'report_period.update', ip, row.id, { name: row.name, fields: Object.keys(input) });
      return this.periodDto(row);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(`${semesterName(period.semester)} đã có đợt "${input.name}"`);
      throw err;
    }
  }

  async deletePeriod(actor: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(actor, 'assessment:manage');
    const period = await this.periodOrThrow(id);
    await assertYearOpen(this.prisma, period.schoolYearId);
    if (period._count.cards > 0) throw new ConflictException('Đợt đã có phiếu gửi cho học sinh nên không xoá được (phiếu được lưu lâu dài)');
    await this.prisma.reportPeriod.delete({ where: { id: period.id } });
    await this.record(actor, 'report_period.delete', ip, period.id, { name: period.name });
  }

  // BGH: tiến độ theo lớp (chỉ số lượng).
  async progress(actor: AuthUser, id: string): Promise<ReportProgressDto> {
    assertPermission(actor, 'score:read:all');
    const period = await this.periodOrThrow(id);
    const [classes, placements, cards, assignments, formula, rules] = await Promise.all([
      this.prisma.schoolClass.findMany({
        where: { schoolYearId: period.schoolYearId },
        include: { grade: true, homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT } },
        orderBy: CLASS_ORDER,
      }),
      placementsAt(this.prisma, period.schoolYearId, period.toDate),
      this.prisma.reportCard.findMany({ where: { periodId: period.id }, include: { ack: true }, orderBy: { version: 'desc' } }),
      this.prisma.teachingAssignment.findMany({
        where: { class: { schoolYearId: period.schoolYearId }, OR: [{ semesterId: null }, { semesterId: period.semesterId }] },
        include: { subject: { select: { gradingType: true } } },
      }),
      this.calendar.formula(),
      this.calendar.ranking(),
    ]);
    const latest = this.latestByStudent(cards);
    const classIds = classes.map((c) => c.id);
    const [periods, counts] = await Promise.all([periodsPerWeekMap(this.prisma, classIds), regularCounts(this.prisma, period.semesterId, classIds)]);
    const gaps = new Map<string, number>();
    const seen = new Set<string>();
    for (const a of assignments) {
      const key = pairKey(a.classId, a.subjectId);
      if (seen.has(key)) continue;
      seen.add(key);
      const comment = a.subject.gradingType === 'COMMENT' ? { ruleCount: rules.comment.regularCount } : null;
      if (regularGap(formula, periods.get(key) ?? null, counts.get(key) ?? 0, comment).missing > 0) gaps.set(a.classId.toString(), (gaps.get(a.classId.toString()) ?? 0) + 1);
    }
    return {
      period: this.periodDto(period),
      classes: classes.map((c) => {
        const studentIds = [...placements.entries()].filter(([, p]) => p.classId === c.id && studyingAt(p, period.toDate)).map(([sid]) => sid);
        const mine = studentIds.map((sid) => latest.get(sid)).filter((card): card is CardRow => !!card && card.classId === c.id);
        return {
          classId: c.id.toString(),
          className: className(c),
          gradeLevel: c.grade.level,
          students: studentIds.length,
          sent: mine.length,
          acked: mine.filter((card) => card.ack).length,
          regularGaps: gaps.get(c.id.toString()) ?? 0,
          homeroomProblemText: homeroomProblemText(c),
        };
      }),
    };
  }

  // ───────────── Lớp (GVCN nhập/gửi; BGH chỉ xem) ─────────────

  async classView(actor: AuthUser, periodId: string, classId: string): Promise<ReportClassDto> {
    const { cls, period, view } = await this.classContext(actor, periodId, classId);
    await this.views.limitReadsFor(actor);
    const students = await this.roster(cls, period);
    const yearClosed = await closedYearName(this.prisma, period.schoolYearId);
    const blockedReason = period.kind === 'TERM' ? await this.termBlocked(period, students) : null;
    const [previews, entries, cards, unpublished, gaps] = await Promise.all([
      this.compute(cls, period, students, blockedReason === null),
      this.prisma.reportEntry.findMany({ where: { periodId: period.id, studentId: { in: students.map((s) => s.id) } } }),
      this.prisma.reportCard.findMany({ where: { periodId: period.id, studentId: { in: students.map((s) => s.id) } }, include: { ack: true }, orderBy: { version: 'desc' } }),
      this.unpublishedSubjects(cls, period),
      this.regularGapLines(cls, period),
    ]);
    const entryOf = new Map(entries.map((e) => [e.studentId.toString(), e]));
    const latest = this.latestByStudent(cards);
    const rows: ReportClassStudentDto[] = students.map((s) => {
      const sid = s.id.toString();
      const sent = latest.get(sid);
      const preview = previews.get(sid)!;
      const e = entryOf.get(sid);
      const lastAck = cards.find((c) => c.studentId === s.id && c.ack);
      return {
        studentId: sid,
        studentCode: s.code,
        fullName: s.fullName,
        entry: e ? { absencesExcused: e.absencesExcused, absencesUnexcused: e.absencesUnexcused, conductLevel: e.conductLevel, comment: e.comment } : null,
        sent: sent ? { version: sent.version, sentAt: sent.sentAt.toISOString() } : null,
        changed: !!sent && blockedReason === null && sent.dataHash !== cardHash(preview),
        ack: lastAck ? this.ackDto(lastAck, sent?.version ?? lastAck.version) : null,
        preview,
      };
    });
    const homeroom = view === 'HOMEROOM';
    return {
      period: this.periodDto(period),
      classId: cls.id.toString(),
      className: className(cls),
      view,
      canEdit: homeroom && !yearClosed && period.kind === 'MID',
      canSend: homeroom && !yearClosed && blockedReason === null && students.length > 0,
      blockedReason,
      readOnlyReason: yearClosed ? closedYearMessage(yearClosed) : homeroom ? null : 'Ban giám hiệu chỉ xem; giáo viên chủ nhiệm nhập và gửi phiếu.',
      homeroomProblemText: homeroomProblemText(cls),
      unpublishedSubjects: unpublished,
      regularGaps: gaps,
      students: rows,
    };
  }

  async saveEntries(actor: AuthUser, periodId: string, classId: string, input: SaveEntriesInput, ip?: string): Promise<ReportClassDto> {
    assertPermission(actor, 'score:enter');
    const { cls, period, view } = await this.classContext(actor, periodId, classId);
    if (view !== 'HOMEROOM') throw new ForbiddenException(ONLY_HOMEROOM_WRITES);
    await assertYearOpen(this.prisma, period.schoolYearId);
    if (period.kind !== 'MID') throw new ConflictException('Đợt cuối kỳ lấy nghỉ, rèn luyện và nhận xét từ tổng kết chính thức, không nhập ở đây');
    const students = new Set((await this.roster(cls, period)).map((s) => s.id.toString()));
    const seen = new Set<string>();
    for (const e of input.entries) {
      if (!students.has(e.studentId)) throw new BadRequestException('Có học sinh không thuộc lớp trong đợt này');
      if (seen.has(e.studentId)) throw new BadRequestException('Một học sinh xuất hiện hai lần');
      seen.add(e.studentId);
    }
    await this.prisma.$transaction(
      input.entries.map((e) => {
        const data = {
          classId: cls.id,
          absencesExcused: e.absencesExcused,
          absencesUnexcused: e.absencesUnexcused,
          conductLevel: e.conductLevel,
          comment: cleanPlainText(e.comment, REPORT_COMMENT_MAX),
          updatedBy: BigInt(actor.id),
        };
        return this.prisma.reportEntry.upsert({
          where: { periodId_studentId: { periodId: period.id, studentId: BigInt(e.studentId) } },
          create: { periodId: period.id, studentId: BigInt(e.studentId), ...data },
          update: data,
        });
      }),
    );
    await this.record(actor, 'report_card.entries', ip, period.id, { classId: cls.id.toString(), period: period.name, rows: input.entries.length });
    return this.classView(actor, periodId, classId);
  }

  // Gửi phiếu: bản chụp mới cho em chưa gửi hoặc có thay đổi (một transaction). Mặc định cả lớp; `studentIds` để gửi lại vài em.
  async send(actor: AuthUser, periodId: string, classId: string, input: SendInput, ip?: string): Promise<ReportSendResultDto> {
    assertPermission(actor, 'score:enter');
    const { cls, period, view } = await this.classContext(actor, periodId, classId);
    if (view !== 'HOMEROOM') throw new ForbiddenException(ONLY_HOMEROOM_WRITES);
    await assertYearOpen(this.prisma, period.schoolYearId);
    const { count, retryAfterSec } = await this.limits.increment('report-send', actor.id, 3600);
    if (count > REPORT_SENDS_PER_HOUR) throw new HttpException(`Bạn gửi phiếu quá nhiều lần, thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    const roster = await this.roster(cls, period);
    const blocked = period.kind === 'TERM' ? await this.termBlocked(period, roster) : null;
    if (blocked) throw new ConflictException(blocked);
    let targets = roster;
    if (input.studentIds?.length) {
      const wanted = new Set(input.studentIds);
      targets = roster.filter((s) => wanted.has(s.id.toString()));
      if (targets.length !== wanted.size) throw new BadRequestException('Có học sinh không thuộc lớp trong đợt này');
    }
    if (targets.length === 0) throw new BadRequestException('Lớp chưa có học sinh nào trong đợt này');
    const [data, cards] = await Promise.all([
      this.compute(cls, period, targets, true),
      this.prisma.reportCard.findMany({ where: { periodId: period.id, studentId: { in: targets.map((s) => s.id) } }, include: { ack: true }, orderBy: { version: 'desc' } }),
    ]);
    const latest = this.latestByStudent(cards);
    const result: ReportSendResultDto = { created: 0, updated: 0, unchanged: 0 };
    const rows: Prisma.ReportCardCreateManyInput[] = [];
    const fresh: bigint[] = [];
    const updated: bigint[] = [];
    for (const s of targets) {
      const card = data.get(s.id.toString())!;
      const hash = cardHash(card);
      const prev = latest.get(s.id.toString());
      if (prev && prev.dataHash === hash) {
        result.unchanged++;
        continue;
      }
      rows.push({ periodId: period.id, studentId: s.id, classId: cls.id, version: (prev?.version ?? 0) + 1, data: card as unknown as Prisma.InputJsonValue, dataHash: hash, sentBy: BigInt(actor.id) });
      if (prev) {
        result.updated++;
        updated.push(s.id);
      } else {
        result.created++;
        fresh.push(s.id);
      }
    }
    if (rows.length > 0) {
      try {
        await this.prisma.$transaction([this.prisma.reportCard.createMany({ data: rows })]);
      } catch (err) {
        if (isUniqueViolation(err)) throw new ConflictException('Phiếu vừa được gửi ở cửa sổ khác, hãy tải lại trang');
        throw err;
      }
      const notify = (ids: bigint[], title: string) =>
        this.notifications.notify(ids.map((userId) => ({ userId: userId.toString(), title, body: 'Mở mục Phiếu liên lạc trong cổng học sinh để xem phiếu và xác nhận đã xem.' })), 'web');
      await notify(fresh, `Phiếu liên lạc ${period.name} đã có, mời cha mẹ xem và xác nhận`);
      await notify(updated, `Phiếu liên lạc ${period.name} đã cập nhật, mời cha mẹ xem và xác nhận lại`);
    }
    await this.record(actor, 'report_card.send', ip, period.id, { classId: cls.id.toString(), period: period.name, ...result });
    return result;
  }

  // Phiên bản hiện hành của cả lớp (để in). GVCN và BGH.
  async classCards(actor: AuthUser, periodId: string, classId: string): Promise<ReportCardDto[]> {
    const { cls, period } = await this.classContext(actor, periodId, classId);
    await this.views.limitReadsFor(actor);
    const students = await this.roster(cls, period);
    const cards = await this.prisma.reportCard.findMany({ where: { periodId: period.id, studentId: { in: students.map((s) => s.id) } }, include: { ack: true }, orderBy: { version: 'desc' } });
    const latest = this.latestByStudent(cards);
    return students.map((s) => latest.get(s.id.toString())).filter((c): c is CardRow => !!c).map((c) => this.cardDto(c));
  }

  // Nhắc em chưa xác nhận phiên bản hiện hành (kênh web), tối đa một lần mỗi ngày mỗi lớp mỗi đợt.
  async remind(actor: AuthUser, periodId: string, classId: string, ip?: string): Promise<{ reminded: number }> {
    assertPermission(actor, 'score:enter');
    const { cls, period, view } = await this.classContext(actor, periodId, classId);
    if (view !== 'HOMEROOM') throw new ForbiddenException(ONLY_HOMEROOM_WRITES);
    await assertYearOpen(this.prisma, period.schoolYearId);
    const students = await this.roster(cls, period);
    const cards = await this.prisma.reportCard.findMany({ where: { periodId: period.id, studentId: { in: students.map((s) => s.id) } }, include: { ack: true }, orderBy: { version: 'desc' } });
    const pending = [...this.latestByStudent(cards).values()].filter((c) => !c.ack).map((c) => c.studentId);
    if (pending.length === 0) return { reminded: 0 };
    const { count } = await this.limits.increment('report-remind', `${period.id}:${cls.id}`, 86_400);
    if (count > 1) throw new HttpException('Hôm nay đã nhắc lớp này rồi, mai nhắc lại nhé', HttpStatus.TOO_MANY_REQUESTS);
    await this.notifications.notify(
      pending.map((userId) => ({ userId: userId.toString(), title: `Nhắc xem phiếu liên lạc ${period.name}`, body: 'Mời cha mẹ mở mục Phiếu liên lạc, xem phiếu và bấm "Xác nhận đã xem".' })),
      'web',
    );
    await this.record(actor, 'report_card.remind', ip, period.id, { classId: cls.id.toString(), period: period.name, students: pending.length });
    return { reminded: pending.length };
  }

  // ───────────── Học sinh / cha mẹ ─────────────

  async myList(actor: AuthUser, q: MyListQuery): Promise<MyReportCardsDto> {
    await this.assertSelf(actor);
    const view = await resolveViewYear(this.prisma, actor, q.schoolYearId);
    if (!view.year) return { years: view.years, schoolYearId: null, items: [] };
    const cards = await this.prisma.reportCard.findMany({
      where: { studentId: BigInt(actor.id), period: { schoolYearId: BigInt(view.year.id) } },
      include: { ack: true, period: { include: { semester: true } } },
      orderBy: [{ version: 'desc' }],
    });
    const seen = new Set<string>();
    const items: MyReportCardsDto['items'] = [];
    for (const c of cards) {
      if (seen.has(c.periodId.toString())) continue;
      seen.add(c.periodId.toString());
      items.push({
        periodId: c.periodId.toString(),
        name: c.period.name,
        kind: c.period.kind,
        semesterName: semesterName(c.period.semester),
        fromDate: day(c.period.fromDate),
        toDate: day(c.period.toDate),
        version: c.version,
        sentAt: c.sentAt.toISOString(),
        acked: !!c.ack,
      });
    }
    items.sort((a, b) => b.toDate.localeCompare(a.toDate));
    return { years: view.years, schoolYearId: view.year.id, items };
  }

  async myCard(actor: AuthUser, periodId: string): Promise<MyReportCardDto> {
    await this.assertSelf(actor);
    const cards = await this.prisma.reportCard.findMany({ where: { studentId: BigInt(actor.id), periodId: parseId(periodId) }, include: { ack: true }, orderBy: { version: 'desc' } });
    if (cards.length === 0) throw new NotFoundException('Chưa có phiếu liên lạc của đợt này');
    await this.views.limitReadsFor(actor);
    const current = cards[0]!;
    const previous = current.ack ? null : cards.find((c) => c.ack);
    return { ...this.cardDto(current), previousAck: previous ? this.ackDto(previous, current.version) : null };
  }

  async ack(actor: AuthUser, periodId: string, input: AckInput, ip?: string): Promise<MyReportCardDto> {
    await this.assertSelf(actor);
    const { count, retryAfterSec } = await this.limits.increment('report-ack', actor.id, 3600);
    if (count > REPORT_ACKS_PER_HOUR) throw new HttpException(`Bạn thao tác quá nhiều lần, thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    const current = await this.prisma.reportCard.findFirst({
      where: { studentId: BigInt(actor.id), periodId: parseId(periodId) },
      include: { ack: true, period: true },
      orderBy: { version: 'desc' },
    });
    if (!current) throw new NotFoundException('Chưa có phiếu liên lạc của đợt này');
    await assertYearOpen(this.prisma, current.period.schoolYearId);
    if (current.version !== input.version) throw new ConflictException('Phiếu vừa được cập nhật, hãy xem lại');
    if (current.ack) throw new ConflictException('Phiếu này đã được xác nhận');
    try {
      await this.prisma.reportAck.create({
        data: {
          cardId: current.id,
          studentId: BigInt(actor.id),
          relation: input.relation,
          comment: cleanPlainText(input.comment, REPORT_ACK_COMMENT_MAX),
          ackedBy: BigInt(actor.id),
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Phiếu này đã được xác nhận');
      throw err;
    }
    const data = current.data as unknown as ReportCardDataDto;
    await this.record(actor, 'report_card.ack', ip, current.periodId, { studentCode: data.student.code, period: current.period.name, relation: input.relation });
    return this.myCard(actor, periodId);
  }

  // ───────────── Nội bộ ─────────────

  private assertStaffScoreRole(actor: AuthUser): void {
    if (!can(actor, 'score:enter') && !can(actor, 'score:read:all')) assertPermission(actor, 'score:read:all');
  }

  private async assertSelf(actor: AuthUser): Promise<void> {
    await scoreAccess(this.prisma, actor, { kind: 'student', studentId: BigInt(actor.id), schoolYearId: null }, { views: ['SELF'], message: 'Chỉ học sinh (và cha mẹ, bằng tài khoản của em) xem được phiếu liên lạc của em' });
  }

  // Quyền trước, rồi mới tìm lớp/đợt: người không có score:read:all không phân biệt "không tồn tại" với "không phải lớp mình".
  private async classContext(actor: AuthUser, periodId: string, classId: string): Promise<{ cls: ClassRow; period: PeriodRow; view: 'HOMEROOM' | 'PRINCIPAL' }> {
    this.assertStaffScoreRole(actor);
    const reader = can(actor, 'score:read:all');
    const cls = await this.prisma.schoolClass.findUnique({ where: { id: parseId(classId) }, include: { grade: true, homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT } } });
    if (!cls) {
      if (reader) throw new NotFoundException('Lớp không tồn tại');
      throw new ForbiddenException(NOT_HOMEROOM);
    }
    const access = await scoreAccess(this.prisma, actor, { kind: 'class', classId: cls.id, schoolYearId: cls.schoolYearId }, { views: ['HOMEROOM', 'PRINCIPAL'], message: NOT_HOMEROOM });
    const period = await this.prisma.reportPeriod.findUnique({ where: { id: parseId(periodId) }, include: PERIOD_INCLUDE });
    if (!period || period.schoolYearId !== cls.schoolYearId) throw new NotFoundException('Không tìm thấy đợt báo điểm của năm học này');
    return { cls, period, view: access.view as 'HOMEROOM' | 'PRINCIPAL' };
  }

  private async periodOrThrow(id: string): Promise<PeriodRow> {
    const period = await this.prisma.reportPeriod.findUnique({ where: { id: parseId(id) }, include: PERIOD_INCLUDE });
    if (!period) throw new NotFoundException('Không tìm thấy đợt báo điểm');
    return period;
  }

  private assertDates(semester: { number: number; startDate: Date; endDate: Date }, kind: 'MID' | 'TERM', from: string, to: string): void {
    if (from > to) throw new BadRequestException('Ngày bắt đầu phải trước hoặc bằng ngày kết thúc');
    const start = day(semester.startDate);
    const end = day(semester.endDate);
    if (from < start || to > end) throw new BadRequestException(`Khoảng ngày phải nằm trong ${semesterName(semester)} (${vnDay(start)} – ${vnDay(end)})`);
    if (kind === 'TERM' && to !== end) throw new BadRequestException(`Đợt cuối kỳ phải kết thúc đúng ngày cuối ${semesterName(semester)} (${vnDay(end)})`);
  }

  // Học sinh của lớp trong đợt = lớp lúc to_date (placementsAt) và còn học tới ngày đó (em nghỉ trước to_date không có phiếu).
  private async roster(cls: { id: bigint; schoolYearId: bigint }, period: { toDate: Date }): Promise<Student[]> {
    const placements = await placementsAt(this.prisma, cls.schoolYearId, period.toDate);
    const ids = [...placements.entries()].filter(([, p]) => p.classId === cls.id && studyingAt(p, period.toDate)).map(([sid]) => BigInt(sid));
    if (ids.length === 0) return [];
    const users = await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, studentProfile: { select: { studentCode: true } } } });
    return users
      .map((u) => ({ id: u.id, code: u.studentProfile?.studentCode ?? '', fullName: u.fullName }))
      .sort((a, b) => byVietnameseName(a.fullName, b.fullName));
  }

  // Đợt cuối kỳ: chỉ gửi khi tổng kết của lớp đã được BGH công bố (term_results.published_at), không chỉ "đã chốt".
  private async termBlocked(period: PeriodRow, students: Student[]): Promise<string | null> {
    if (students.length === 0) return null;
    const published = await this.prisma.termResult.count({
      where: { semesterId: period.semesterId, studentId: { in: students.map((s) => s.id) }, publishedAt: { not: null } },
    });
    if (published >= students.length) return null;
    const finalized = await this.prisma.termResult.count({ where: { semesterId: period.semesterId, studentId: { in: students.map((s) => s.id) } } });
    return finalized >= students.length
      ? `Tổng kết ${semesterName(period.semester)} của lớp đã chốt nhưng Ban giám hiệu chưa công bố; chỉ gửi phiếu cuối kỳ sau khi công bố`
      : `Học kỳ chưa chốt tổng kết (${semesterName(period.semester)}); phiếu cuối kỳ lấy kết quả chính thức nên chỉ gửi sau khi Ban giám hiệu chốt và công bố`;
  }

  // Phiếu tính ngay lúc này của các em (điểm đã công bố).
  private async compute(cls: ClassRow, period: PeriodRow, students: Student[], withOfficial: boolean): Promise<Map<string, ReportCardDataDto>> {
    const out = new Map<string, ReportCardDataDto>();
    if (students.length === 0) return out;
    const ids = students.map((s) => s.id);
    const [facts, assignments, periods, formula, rules, header, entries, terms] = await Promise.all([
      this.views.publishedFacts(ids, period.semesterId),
      this.prisma.teachingAssignment.findMany({
        where: { classId: cls.id, OR: [{ semesterId: null }, { semesterId: period.semesterId }] },
        include: { subject: { select: { id: true, name: true, gradingType: true } } },
      }),
      periodsPerWeekMap(this.prisma, [cls.id]),
      this.calendar.formula(),
      this.calendar.ranking(),
      this.header(),
      period.kind === 'MID' ? this.prisma.reportEntry.findMany({ where: { periodId: period.id, studentId: { in: ids } } }) : [],
      period.kind === 'TERM' && withOfficial
        ? this.prisma.termResult.findMany({ where: { semesterId: period.semesterId, studentId: { in: ids }, publishedAt: { not: null } } })
        : [],
    ]);
    // Môn của lớp ở học kỳ + môn em có điểm ở lớp cũ (điểm đi theo học sinh).
    const subjectMap = new Map<string, CardSubject>();
    for (const a of assignments) {
      subjectMap.set(a.subject.id.toString(), { id: a.subject.id.toString(), name: a.subject.name, gradingType: a.subject.gradingType, periodsPerWeek: periods.get(pairKey(cls.id, a.subject.id)) ?? null });
    }
    const extra = [...new Set(facts.map((f) => f.subjectId.toString()))].filter((sid) => !subjectMap.has(sid));
    if (extra.length > 0) {
      for (const s of await this.prisma.subject.findMany({ where: { id: { in: extra.map((x) => BigInt(x)) } } })) {
        subjectMap.set(s.id.toString(), { id: s.id.toString(), name: s.name, gradingType: s.gradingType, periodsPerWeek: periods.get(pairKey(cls.id, s.id)) ?? null });
      }
    }
    const subjectList = [...subjectMap.values()].sort((a, b) => a.name.localeCompare(b.name, 'vi'));
    const entryOf = new Map(entries.map((e) => [e.studentId.toString(), e]));
    const termOf = new Map(terms.map((t) => [t.studentId.toString(), t]));
    const periodSemesterName = semesterName(period.semester);
    for (const s of students) {
      const sid = s.id.toString();
      const mine: CardFact[] = facts
        .filter((f) => f.studentId === s.id)
        .map((f) => ({ subjectId: f.subjectId.toString(), type: f.type, testDate: day(f.testDate), value: f.value, verdict: f.verdict, status: f.status }));
      out.set(
        sid,
        buildReportCard({
          header,
          period: { id: period.id.toString(), name: period.name, kind: period.kind, fromDate: day(period.fromDate), toDate: day(period.toDate) },
          schoolYearName: period.schoolYear.name,
          semesterName: periodSemesterName,
          student: { id: sid, code: s.code, fullName: s.fullName },
          className: className(cls),
          homeroomName: cls.homeroomTeacher?.fullName ?? null,
          subjects: subjectList,
          facts: mine,
          formula,
          rules,
          official: period.kind === 'MID' ? this.midOfficial(entryOf.get(sid)) : this.termOfficial(termOf.get(sid)),
        }),
      );
    }
    return out;
  }

  private midOfficial(e: { absencesExcused: number; absencesUnexcused: number; conductLevel: ResultLevel | null; comment: string | null } | undefined): CardOfficial {
    return {
      absences: e ? { excused: e.absencesExcused, unexcused: e.absencesUnexcused } : null,
      conduct: e?.conductLevel ?? null,
      comment: e?.comment ?? null,
    };
  }

  private termOfficial(t: { learning: ResultLevel | null; conduct: ResultLevel | null; data: Prisma.JsonValue } | undefined): CardOfficial {
    if (!t) return { absences: null, conduct: null, learning: null, learningReasons: ['Chưa có tổng kết đã công bố'], comment: null };
    const data = t.data as unknown as {
      absences: { excused: number; unexcused: number } | null;
      conductComment: string | null;
      learningReasons: string[];
      subjects: { subjectId: string; average: number | null; verdict: ScoreVerdict | null }[];
    };
    return {
      absences: data.absences ?? null,
      conduct: t.conduct,
      learning: t.learning,
      learningReasons: data.learningReasons ?? [],
      comment: data.conductComment ?? null,
      subjects: new Map((data.subjects ?? []).map((s) => [s.subjectId, { average: s.average, verdict: s.verdict }])),
    };
  }

  private async header(): Promise<ReportCardDataDto['header']> {
    const [schoolName, authority, motto] = await Promise.all([
      this.settings.effective('school.name'),
      this.settings.effective('report.authority_line'),
      this.settings.effective('report.show_national_motto'),
    ]);
    return { schoolName: String(schoolName ?? ''), authorityLine: cleanPlainText(String(authority ?? ''), REPORT_AUTHORITY_LINE_MAX) ?? '', showMotto: motto !== 'false' };
  }

  // Môn còn đợt giữa kỳ/cuối kỳ chưa công bố có ngày kiểm tra trong khoảng của đợt (chỉ tên môn, không giá trị).
  private async unpublishedSubjects(cls: { id: bigint }, period: PeriodRow): Promise<string[]> {
    const rows = await this.prisma.assessmentClass.findMany({
      where: {
        classId: cls.id,
        status: { not: 'PUBLISHED' },
        assessment: { semesterId: period.semesterId, status: 'ACTIVE', type: { in: ['GIUA_KY', 'CUOI_KY'] }, testDate: { gte: period.fromDate, lte: period.toDate } },
      },
      select: { assessment: { select: { subject: { select: { name: true } } } } },
    });
    return [...new Set(rows.map((r) => r.assessment.subject.name))].sort((a, b) => a.localeCompare(b, 'vi'));
  }

  private async regularGapLines(cls: { id: bigint }, period: PeriodRow): Promise<string[]> {
    const [assignments, periods, counts, formula, rules] = await Promise.all([
      this.prisma.teachingAssignment.findMany({
        where: { classId: cls.id, OR: [{ semesterId: null }, { semesterId: period.semesterId }] },
        include: { subject: { select: { name: true, gradingType: true } } },
      }),
      periodsPerWeekMap(this.prisma, [cls.id]),
      regularCounts(this.prisma, period.semesterId, [cls.id]),
      this.calendar.formula(),
      this.calendar.ranking(),
    ]);
    const lines = new Map<string, string>();
    for (const a of assignments) {
      const key = pairKey(a.classId, a.subjectId);
      const comment = a.subject.gradingType === 'COMMENT' ? { ruleCount: rules.comment.regularCount } : null;
      const line = regularGapLine(a.subject.name, regularGap(formula, periods.get(key) ?? null, counts.get(key) ?? 0, comment), comment);
      if (line) lines.set(key, line);
    }
    return [...lines.values()].sort((a, b) => a.localeCompare(b, 'vi'));
  }

  // Phiên bản lớn nhất của mỗi em (cards đã sắp version giảm dần).
  private latestByStudent(cards: CardRow[]): Map<string, CardRow> {
    const out = new Map<string, CardRow>();
    for (const c of cards) if (!out.has(c.studentId.toString())) out.set(c.studentId.toString(), c);
    return out;
  }

  private ackDto(card: CardRow, currentVersion: number): ReportAckDto {
    const data = card.data as unknown as ReportCardDataDto;
    const ack = card.ack!;
    return {
      relation: ack.relation,
      comment: ack.comment,
      ackedAt: ack.ackedAt.toISOString(),
      version: card.version,
      current: card.version === currentVersion,
      sentence: ackSentence({ ackedAt: ack.ackedAt, relation: ack.relation, studentName: data.student.fullName, className: data.className, periodName: data.period.name }),
    };
  }

  private cardDto(card: CardRow): ReportCardDto {
    return {
      periodId: card.periodId.toString(),
      studentId: card.studentId.toString(),
      version: card.version,
      sentAt: card.sentAt.toISOString(),
      data: card.data as unknown as ReportCardDataDto,
      ack: card.ack ? this.ackDto(card, card.version) : null,
    };
  }

  private periodDto(p: PeriodRow): ReportPeriodDto {
    return {
      id: p.id.toString(),
      schoolYearId: p.schoolYearId.toString(),
      schoolYearName: p.schoolYear.name,
      semesterId: p.semesterId.toString(),
      semesterName: semesterName(p.semester),
      name: p.name,
      kind: p.kind,
      fromDate: day(p.fromDate),
      toDate: day(p.toDate),
      sendDeadline: p.sendDeadline?.toISOString() ?? null,
      note: p.note,
      cardsSent: p._count.cards,
    };
  }

  // Audit chỉ lớp, đợt, số lượng, quan hệ: không bao giờ điểm, mức xếp loại, nhận xét hay ý kiến.
  private record(actor: AuthUser, action: string, ip: string | undefined, periodId: bigint, params: Record<string, unknown>) {
    return this.audit.record({ userId: actor.id, channel: 'web', action, targetType: 'report_period', targetId: periodId.toString(), params, ok: true, ip });
  }
}
