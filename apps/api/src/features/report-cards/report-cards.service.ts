import { isDeepStrictEqual } from 'node:util';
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
import { buildReportCard, cardContent, cleanPlainText, type CardFact, type CardOfficial, type CardSubject } from './report-card-rules.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, CLASS_ORDER, className, type ClassNameParts } from '../academic/class-name.js';
import { loadTermSnapshots, type TermRow } from '../term-results/term-snapshots.js';
import { absencesOf, loadSentCards, sentCardData, versionRows, type CardVersion, type SentCard } from './report-card-versions.js';

const day = (d: Date) => d.toISOString().slice(0, 10);
const toDate = (text: string) => new Date(`${text}T00:00:00Z`);
const vnDay = (text: string) => text.split('-').reverse().join('/');
const NOT_HOMEROOM = 'Bạn chỉ xem được phiếu liên lạc của lớp mình chủ nhiệm';
const ONLY_HOMEROOM_WRITES = 'Chỉ giáo viên chủ nhiệm của lớp nhập và gửi phiếu liên lạc';

const SENT = { versions: { some: {} } } satisfies Prisma.ReportCardWhereInput; // phiếu đã gửi ít nhất một lần
const PERIOD_INCLUDE = { semester: { include: { schoolYear: true } }, _count: { select: { cards: { where: SENT } } } } satisfies Prisma.ReportPeriodInclude;
type PeriodRow = Prisma.ReportPeriodGetPayload<{ include: typeof PERIOD_INCLUDE }>;
type ClassRow = ClassNameParts & { id: bigint; schoolYearId: bigint; homeroomTeacherId: bigint | null; homeroomTeacher: { fullName: string; status: string; teacherProfile: unknown; roles: { role: { code: string } }[] } | null };
type Student = { id: bigint; code: string; fullName: string };
// Trạng thái gửi/xác nhận của phiếu (không đọc điểm).
const STATUS_INCLUDE = { versions: { orderBy: { version: 'desc' }, select: { version: true, sentAt: true, ack: true } } } satisfies Prisma.ReportCardInclude;

type SentView = { card: SentCard; latest: CardVersion; data: ReportCardDataDto };

// Phiếu liên lạc (bước 53). Quyền đọc qua scoreAccess (chủ nhiệm lớp: HOMEROOM; BGH: PRINCIPAL chỉ xem; học sinh: SELF).
// Ghi: BGH tạo đợt (assessment:manage); GVCN nhập, gửi, nhắc; học sinh/cha mẹ xác nhận. Mỗi lần gửi là một phiên bản chỉ thêm.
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
    const periods = year ? await this.prisma.reportPeriod.findMany({ where: { semester: { schoolYearId: year.id } }, include: PERIOD_INCLUDE, orderBy: [{ toDate: 'desc' }, { id: 'desc' }] }) : [];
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
    await assertYearOpen(this.prisma, period.semester.schoolYearId);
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
    await assertYearOpen(this.prisma, period.semester.schoolYearId);
    if (period._count.cards > 0) throw new ConflictException('Đợt đã có phiếu gửi cho học sinh nên không xoá được (phiếu được lưu lâu dài)');
    // Chỉ có phần GVCN nhập nháp, chưa gửi phiếu nào.
    await this.prisma.$transaction([
      this.prisma.reportCard.deleteMany({ where: { periodId: period.id, versions: { none: {} } } }),
      this.prisma.reportPeriod.delete({ where: { id: period.id } }),
    ]);
    await this.record(actor, 'report_period.delete', ip, period.id, { name: period.name });
  }

  // BGH: tiến độ theo lớp (chỉ số lượng).
  async progress(actor: AuthUser, id: string): Promise<ReportProgressDto> {
    assertPermission(actor, 'score:read:all');
    const period = await this.periodOrThrow(id);
    const [classes, placements, cards, assignments, formula, rules] = await Promise.all([
      this.prisma.schoolClass.findMany({
        where: { schoolYearId: period.semester.schoolYearId },
        include: { grade: true, homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT } },
        orderBy: CLASS_ORDER,
      }),
      placementsAt(this.prisma, period.semester.schoolYearId, period.toDate),
      this.prisma.reportCard.findMany({ where: { periodId: period.id, ...SENT }, include: STATUS_INCLUDE }),
      this.prisma.teachingAssignment.findMany({
        where: { class: { schoolYearId: period.semester.schoolYearId }, OR: [{ semesterId: null }, { semesterId: period.semesterId }] },
        include: { subject: { select: { gradingType: true } } },
      }),
      this.calendar.formula(),
      this.calendar.ranking(),
    ]);
    const sentOf = new Map(cards.map((c) => [c.studentId.toString(), c]));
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
        const mine = studentIds.map((sid) => sentOf.get(sid)).filter((card) => card?.classId === c.id);
        return {
          classId: c.id.toString(),
          className: className(c),
          gradeLevel: c.grade.level,
          students: studentIds.length,
          sent: mine.length,
          acked: mine.filter((card) => card?.versions[0]?.ack).length,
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
    const yearClosed = await closedYearName(this.prisma, period.semester.schoolYearId);
    const blockedReason = period.kind === 'TERM' ? await this.termBlocked(period, students) : null;
    const [previews, entries, cards, unpublished, gaps] = await Promise.all([
      this.compute(cls, period, students, blockedReason === null),
      period.kind === 'MID' ? this.prisma.reportCard.findMany({ where: { periodId: period.id, studentId: { in: students.map((s) => s.id) } } }) : [],
      this.sentCards(period, students.map((s) => s.id)),
      this.unpublishedSubjects(cls, period),
      this.regularGapLines(cls, period),
    ]);
    const entryOf = new Map(entries.map((e) => [e.studentId.toString(), e]));
    const rows: ReportClassStudentDto[] = students.map((s) => {
      const sid = s.id.toString();
      const sent = cards.get(sid);
      const preview = previews.get(sid)!;
      const e = entryOf.get(sid);
      const lastAck = sent?.card.versions.find((v) => v.ack);
      return {
        studentId: sid,
        studentCode: s.code,
        fullName: s.fullName,
        entry: e && absencesOf(e) ? { absencesExcused: e.absencesExcused, absencesUnexcused: e.absencesUnexcused, conductLevel: e.conductLevel, comment: e.comment } : null,
        sent: sent ? { version: sent.latest.version, sentAt: sent.latest.sentAt.toISOString() } : null,
        changed: !!sent && blockedReason === null && !this.sameCard(sent, cls.id, preview),
        ack: lastAck ? this.ackDto(sent!.card, lastAck, sent!.latest.version) : null,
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
    await assertYearOpen(this.prisma, period.semester.schoolYearId);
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
        return this.prisma.reportCard.upsert({
          where: { periodId_studentId: { periodId: period.id, studentId: BigInt(e.studentId) } },
          create: { periodId: period.id, studentId: BigInt(e.studentId), ...data },
          update: data,
        });
      }),
    );
    await this.record(actor, 'report_card.entries', ip, period.id, { classId: cls.id.toString(), period: period.name, rows: input.entries.length });
    return this.classView(actor, periodId, classId);
  }

  // Gửi phiếu: phiên bản mới cho em chưa gửi hoặc có thay đổi (một transaction). Mặc định cả lớp; `studentIds` để gửi lại vài em.
  async send(actor: AuthUser, periodId: string, classId: string, input: SendInput, ip?: string): Promise<ReportSendResultDto> {
    assertPermission(actor, 'score:enter');
    const { cls, period, view } = await this.classContext(actor, periodId, classId);
    if (view !== 'HOMEROOM') throw new ForbiddenException(ONLY_HOMEROOM_WRITES);
    await assertYearOpen(this.prisma, period.semester.schoolYearId);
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
      this.sentCards(period, targets.map((s) => s.id)),
    ]);
    const result: ReportSendResultDto = { created: 0, updated: 0, unchanged: 0 };
    const next: { studentId: bigint; version: number; data: ReportCardDataDto }[] = [];
    const fresh: bigint[] = [];
    const updated: bigint[] = [];
    for (const s of targets) {
      const card = data.get(s.id.toString())!;
      const prev = cards.get(s.id.toString());
      if (prev && this.sameCard(prev, cls.id, card)) {
        result.unchanged++;
        continue;
      }
      next.push({ studentId: s.id, version: (prev?.latest.version ?? 0) + 1, data: card });
      if (prev) {
        result.updated++;
        updated.push(s.id);
      } else {
        result.created++;
        fresh.push(s.id);
      }
    }
    if (next.length > 0) {
      await this.writeVersions(cls.id, period.id, BigInt(actor.id), next);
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
    const cards = await this.sentCards(period, students.map((s) => s.id));
    return students.flatMap((s) => cards.get(s.id.toString()) ?? []).map((c) => this.cardDto(c));
  }

  // Nhắc em chưa xác nhận phiên bản hiện hành (kênh web), tối đa một lần mỗi ngày mỗi lớp mỗi đợt.
  async remind(actor: AuthUser, periodId: string, classId: string, ip?: string): Promise<{ reminded: number }> {
    assertPermission(actor, 'score:enter');
    const { cls, period, view } = await this.classContext(actor, periodId, classId);
    if (view !== 'HOMEROOM') throw new ForbiddenException(ONLY_HOMEROOM_WRITES);
    await assertYearOpen(this.prisma, period.semester.schoolYearId);
    const students = await this.roster(cls, period);
    const cards = await this.prisma.reportCard.findMany({ where: { periodId: period.id, studentId: { in: students.map((s) => s.id) }, ...SENT }, include: STATUS_INCLUDE });
    const pending = cards.filter((c) => !c.versions[0]!.ack).map((c) => c.studentId);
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
      where: { studentId: BigInt(actor.id), period: { semester: { schoolYearId: BigInt(view.year.id) } }, ...SENT },
      include: { ...STATUS_INCLUDE, period: { include: { semester: true } } },
    });
    const items: MyReportCardsDto['items'] = cards.map((c) => ({
      periodId: c.periodId.toString(),
      name: c.period.name,
      kind: c.period.kind,
      semesterName: semesterName(c.period.semester),
      fromDate: day(c.period.fromDate),
      toDate: day(c.period.toDate),
      version: c.versions[0]!.version,
      sentAt: c.versions[0]!.sentAt.toISOString(),
      acked: !!c.versions[0]!.ack,
    }));
    items.sort((a, b) => b.toDate.localeCompare(a.toDate));
    return { years: view.years, schoolYearId: view.year.id, items };
  }

  async myCard(actor: AuthUser, periodId: string): Promise<MyReportCardDto> {
    await this.assertSelf(actor);
    const id = BigInt(actor.id);
    const period = await this.prisma.reportPeriod.findUnique({ where: { id: parseId(periodId) } });
    const current = period && (await this.sentCards(period, [id])).get(id.toString());
    if (!current) throw new NotFoundException('Chưa có phiếu liên lạc của đợt này');
    await this.views.limitReadsFor(actor);
    const { card, latest } = current;
    const previous = latest.ack ? null : card.versions.find((v) => v.ack);
    return { ...this.cardDto(current), previousAck: previous ? this.ackDto(card, previous, latest.version) : null };
  }

  async ack(actor: AuthUser, periodId: string, input: AckInput, ip?: string): Promise<MyReportCardDto> {
    await this.assertSelf(actor);
    const { count, retryAfterSec } = await this.limits.increment('report-ack', actor.id, 3600);
    if (count > REPORT_ACKS_PER_HOUR) throw new HttpException(`Bạn thao tác quá nhiều lần, thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    const current = await this.prisma.reportCard.findFirst({
      where: { studentId: BigInt(actor.id), periodId: parseId(periodId), ...SENT },
      include: { ...STATUS_INCLUDE, period: { include: { semester: true } }, student: { select: { studentProfile: { select: { studentCode: true } } } } },
    });
    if (!current) throw new NotFoundException('Chưa có phiếu liên lạc của đợt này');
    await assertYearOpen(this.prisma, current.period.semester.schoolYearId);
    const latest = current.versions[0]!;
    if (latest.version !== input.version) throw new ConflictException('Phiếu vừa được cập nhật, hãy xem lại');
    if (latest.ack) throw new ConflictException('Phiếu này đã được xác nhận');
    try {
      await this.prisma.reportAck.create({
        data: {
          cardId: current.id,
          version: latest.version,
          relation: input.relation,
          comment: cleanPlainText(input.comment, REPORT_ACK_COMMENT_MAX),
          ackedBy: BigInt(actor.id),
        },
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Phiếu này đã được xác nhận');
      throw err;
    }
    await this.record(actor, 'report_card.ack', ip, current.periodId, { studentCode: current.student.studentProfile?.studentCode, period: current.period.name, relation: input.relation });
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
    if (!period || period.semester.schoolYearId !== cls.schoolYearId) throw new NotFoundException('Không tìm thấy đợt báo điểm của năm học này');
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
    const inTerm = { schoolYearId: period.semester.schoolYearId, term: period.semester.number, studentId: { in: students.map((s) => s.id) } };
    const published = await this.prisma.termResult.count({
      where: { ...inTerm, publishedAt: { not: null } },
    });
    if (published >= students.length) return null;
    const finalized = await this.prisma.termResult.count({ where: inTerm });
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
      period.kind === 'MID' ? this.prisma.reportCard.findMany({ where: { periodId: period.id, studentId: { in: ids } } }) : [],
      period.kind === 'TERM' && withOfficial
        ? loadTermSnapshots(this.prisma, { schoolYearId: period.semester.schoolYearId, term: period.semester.number, studentId: { in: ids }, publishedAt: { not: null } })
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
    const termOf = new Map(terms.map((t) => [t.studentId.toString(), t.row]));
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
          schoolYearName: period.semester.schoolYear.name,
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
      absences: e ? absencesOf(e) : null,
      conduct: e?.conductLevel ?? null,
      comment: e?.comment ?? null,
    };
  }

  private termOfficial(t: TermRow | undefined): CardOfficial {
    if (!t) return { absences: null, conduct: null, learning: null, learningReasons: ['Chưa có tổng kết đã công bố'], comment: null };
    return {
      absences: t.absences,
      conduct: t.conduct,
      learning: t.learning,
      learningReasons: t.learningReasons,
      comment: t.conductComment,
      subjects: new Map(t.subjects.map((s) => [s.subjectId, { average: s.average, verdict: s.verdict }])),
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
        publishedAt: null,
        assessment: { semesterId: period.semesterId, cancelledAt: null, type: { in: ['GIUA_KY', 'CUOI_KY'] }, testDate: { gte: period.fromDate, lte: period.toDate } },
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

  // Phiếu đã gửi của các em trong một đợt, kèm nội dung phiên bản mới nhất.
  private async sentCards(period: { id: bigint; semesterId: bigint }, studentIds: bigint[]): Promise<Map<string, SentView>> {
    const cards = await loadSentCards(this.prisma, { periodId: period.id, studentId: { in: studentIds } });
    if (cards.length === 0) return new Map();
    const [header, rules, facts] = await Promise.all([this.header(), this.calendar.ranking(), this.views.publishedFacts(cards.map((c) => c.studentId), period.semesterId)]);
    return new Map(
      cards.map((card) => {
        const mine = facts.filter((f) => f.studentId === card.studentId).map((f) => ({ ...f, subjectId: f.subjectId.toString(), testDate: day(f.testDate) }));
        const latest = card.versions[0]!;
        return [card.studentId.toString(), { card, latest, data: sentCardData(card, latest, { header, rules, facts: mine }) }];
      }),
    );
  }

  private sameCard(sent: SentView, classId: bigint, now: ReportCardDataDto): boolean {
    return sent.card.classId === classId && isDeepStrictEqual(cardContent(sent.data), cardContent(now));
  }

  // Ghi phiên bản mới của nhiều phiếu trong một transaction. Khoá dòng phiếu rồi kiểm lại số phiên bản: hai cửa sổ cùng gửi thì một bên nhận 409.
  private async writeVersions(classId: bigint, periodId: bigint, senderId: bigint, next: { studentId: bigint; version: number; data: ReportCardDataDto }[]): Promise<void> {
    const studentIds = next.map((n) => n.studentId);
    await this.prisma.$transaction(async (tx) => {
      await tx.reportCard.createMany({ data: studentIds.map((studentId) => ({ periodId, studentId, classId, updatedBy: senderId })), skipDuplicates: true });
      const mine = { periodId, studentId: { in: studentIds } };
      await tx.reportCard.updateMany({ where: mine, data: { classId } }); // khoá các dòng phiếu
      const cards = await tx.reportCard.findMany({ where: mine, select: { id: true, studentId: true, versions: { orderBy: { version: 'desc' }, take: 1, select: { version: true } } } });
      const cardOf = new Map(cards.map((c) => [c.studentId, c]));
      const rows = next.map((n) => {
        const card = cardOf.get(n.studentId)!;
        if ((card.versions[0]?.version ?? 0) + 1 !== n.version) throw new ConflictException('Phiếu vừa được gửi ở cửa sổ khác, hãy tải lại trang');
        return versionRows(card.id, n.version, senderId, n.data);
      });
      await tx.reportCardVersion.createMany({ data: rows.map((r) => r.version) });
      await tx.reportCardSubject.createMany({ data: rows.flatMap((r) => r.subjects) });
      await tx.reportCardRegularScore.createMany({ data: rows.flatMap((r) => r.regularScores) });
    });
  }

  private ackDto(card: SentCard, v: CardVersion, currentVersion: number): ReportAckDto {
    const ack = v.ack!;
    return {
      relation: ack.relation,
      comment: ack.comment,
      ackedAt: ack.ackedAt.toISOString(),
      version: v.version,
      current: v.version === currentVersion,
      sentence: ackSentence({ ackedAt: ack.ackedAt, relation: ack.relation, studentName: card.student.fullName, className: className(card.class), periodName: card.period.name }),
    };
  }

  private cardDto({ card, latest, data }: SentView): ReportCardDto {
    return {
      periodId: card.periodId.toString(),
      studentId: card.studentId.toString(),
      version: latest.version,
      sentAt: latest.sentAt.toISOString(),
      data,
      ack: latest.ack ? this.ackDto(card, latest, latest.version) : null,
    };
  }

  private periodDto(p: PeriodRow): ReportPeriodDto {
    return {
      id: p.id.toString(),
      schoolYearId: p.semester.schoolYearId.toString(),
      schoolYearName: p.semester.schoolYear.name,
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
