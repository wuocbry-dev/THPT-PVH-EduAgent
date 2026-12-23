import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import {
  classifyLearning,
  formatScore,
  needsRetest,
  needsSummer,
  parseScore,
  parseVerdict,
  PENDING_OUTCOMES,
  RANKING_NOTE,
  relearning,
  RESULT_LEVEL_NAMES,
  RESULT_LEVELS,
  retestEligible,
  SCORE_FORMULA_NOTE,
  SCORE_VERDICT_SHORT,
  STUDENT_TITLE_NAMES,
  STUDENT_TITLES,
  studentTitle,
  summerOutcome,
  YEAR_OUTCOME_NAMES,
  YEAR_OUTCOMES,
  yearConduct,
  yearOutcome,
  type ClassTermResultsDto,
  type LevelCounts,
  type MyTermResultsDto,
  type RankingRules,
  type ResultLevel,
  type RosterMarkDto,
  type ScoreFormula,
  type ScoreVerdict,
  type ScoreView,
  type StudentTitle,
  type SubjectResultInput,
  type HomeroomProblem,
  type TermActionResultDto,
  type TermBlockedClassDto,
  type TermStudentResultDto,
  type TermSubjectColumnDto,
  type TermSubjectResultDto,
  type TermSummaryDto,
  type TermSummaryGroupDto,
  type TermSummaryStudentDto,
  type YearOutcome,
} from '@pvh/shared';
import ExcelJS from 'exceljs';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { assertYearOpen, closedYearName } from '../academic/school-year-guard.js';
import { resolveViewYear } from '../academic/viewable-years.js';
import { HOMEROOM_TEACHER_SELECT, homeroomProblem, homeroomProblemText, type HomeroomFacts } from '../academic/homeroom.js';
import { scoreAccess } from '../scores/score-access.js';
import { enrolledThroughYear, placementsAt } from '../academic/enrollment.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { safeCell } from '../roster/excel.js';
import { ScoreAdjustmentsService } from '../scores/score-adjustments.service.js';
import { ScoreCalendarService } from '../scores/score-calendar.service.js';
import { ScoreViewsService } from '../scores/score-views.service.js';
import { ScoresService } from '../scores/scores.service.js';
import { byVietnameseName } from '../scores/scores.service.js';
import type { FinalizeInput, PeriodQuery, PublishInput, SummaryQuery, SummerInput, YearQuery } from './dto/term-results.dto.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, CLASS_ORDER, className } from '../academic/class-name.js';

// Quy tắc đã dùng để tính một bản chụp (lưu ở term_results.rules).
interface UsedRules {
  ranking: RankingRules;
  formula: ScoreFormula;
}

interface RetestEntry {
  subjectId: string;
  value: number | null;
  verdict: ScoreVerdict | null;
}

// Nội dung cột term_results.data.
interface SnapshotData {
  studentCode: string;
  fullName: string;
  className: string;
  subjects: TermSubjectResultDto[];
  learningReasons: string[];
  conductComment: string | null;
  absences: { excused: number; unexcused: number } | null;
  outcomeReasons: string[];
  relearning: ResultLevel | null;
  retest: RetestEntry[] | null;
}

// Kết quả tổng kết của một học sinh trong một kỳ (vừa tính lại, hoặc đọc từ bản chụp).
type TermRow = Omit<TermStudentResultDto, 'subjects' | 'mark'> & { classId: string; subjects: TermSubjectResultDto[] };

interface ClassInfo {
  id: bigint;
  schoolYearId: bigint;
  name: string;
  gradeLevel: number;
}

type Snapshot = Prisma.TermResultGetPayload<object>;

const FINAL_GRADE = 12;
const json = (v: unknown) => v as Prisma.InputJsonValue;
const emptyLevels = (): LevelCounts => ({ TOT: 0, KHA: 0, DAT: 0, CHUA_DAT: 0, NONE: 0 });

// Tổng kết theo Thông tư 22/2021 (bước 34). Mọi kết quả là HÀM THUẦN ở @pvh/shared tính lại từ điểm đã công bố và rèn luyện;
// khi BGH chốt (học kỳ đã khoá sổ) thì lưu bản chụp term_results và từ đó luôn đọc bản chụp. Bản chụp chỉ đổi khi duyệt điều
// chỉnh điểm, rèn luyện được BGH mở lại, hoặc BGH nhập kết quả sau hè; mỗi lần đổi ghi term_result_history.
// Quyền: chủ nhiệm (isHomeroomOf + score:enter) và BGH (score:read:all) xem lớp; BGH (assessment:manage) chốt, công bố, nhập
// kết quả sau hè; học sinh chỉ xem của mình khi đã công bố. ADMIN không có quyền nào. Audit chỉ ghi lớp, kỳ, số lượng.
@Injectable()
export class TermResultsService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
    private readonly calendar: ScoreCalendarService,
    private readonly views: ScoreViewsService,
    private readonly adjustments: ScoreAdjustmentsService,
    private readonly scores: ScoresService,
  ) {}

  onModuleInit(): void {
    // Duyệt điều chỉnh điểm sau khi chốt: tính lại bản chụp của em (học kỳ của đợt và cả năm).
    this.adjustments.onApproved(({ studentId, semesterId, approvedBy, reason }) =>
      this.refresh([studentId], semesterId, 'ADJUST', approvedBy, reason).then(() => undefined),
    );
    // Bước 36: huỷ / khôi phục đợt thi → tính lại bản chụp đã chốt (nguồn CANCEL); xem trước tác động trước khi huỷ.
    this.scores.onCancelChanged(async ({ studentIds, semesterId, actorId, reason }) => {
      const r = await this.refreshDetailed(studentIds, semesterId, 'CANCEL', actorId, reason);
      return { publishedStudentIds: r.publishedStudentIds };
    });
    this.scores.setCancelPreviewer((c) => this.cancelImpact(c.assessmentId, c.semesterId, c.studentIds));
  }

  // ───────────── Xem ─────────────

  async classResults(actor: AuthUser, classId: string, q: PeriodQuery): Promise<ClassTermResultsDto> {
    this.assertAnyRole(actor);
    const reader = can(actor, 'score:read:all');
    const row = await this.prisma.schoolClass.findUnique({ where: { id: parseId(classId) }, include: { grade: true } });
    if (!row) {
      if (reader) throw new NotFoundException('Lớp không tồn tại');
      throw new ForbiddenException('Bạn chỉ xem được tổng kết lớp mình chủ nhiệm');
    }
    const view = (
      await scoreAccess(
        this.prisma,
        actor,
        { kind: 'class', classId: row.id, schoolYearId: row.schoolYearId },
        { views: ['PRINCIPAL', 'HOMEROOM'], message: 'Bạn chỉ xem được tổng kết lớp mình chủ nhiệm' },
      )
    ).view as ScoreView;
    const cls: ClassInfo = { id: row.id, schoolYearId: row.schoolYearId, name: className(row), gradeLevel: row.grade.level };
    const period = await this.period(cls.schoolYearId, q.semesterId);
    await this.views.limitReadsFor(actor);

    const rows = await this.classRows(cls, period.semesterId);
    const marks = await this.marks(cls, rows.map((r) => BigInt(r.studentId)));
    const subjects = this.columns(rows);
    const finalized = rows.length > 0 && rows.every((r) => r.finalizedAt);
    // Năm học đã kết thúc (bước 35): không chốt/công bố nữa; kết quả sau hè chỉ của năm liền trước năm hiện hành.
    const yearClosed = !!(await closedYearName(this.prisma, cls.schoolYearId));
    const summerOpen = !yearClosed || (await this.summerYearOpen(cls.schoolYearId));
    const manager = can(actor, 'assessment:manage');
    return {
      classId: cls.id.toString(),
      className: cls.name,
      gradeLevel: cls.gradeLevel,
      schoolYearName: period.schoolYearName,
      yearClosed,
      semesterId: period.semesterId?.toString() ?? null,
      periodName: period.name,
      view,
      finalized,
      finalizedAt: rows.find((r) => r.finalizedAt)?.finalizedAt ?? null,
      publishedAt: rows.find((r) => r.publishedAt)?.publishedAt ?? null,
      locked: period.locked,
      canFinalize: manager && !yearClosed && period.locked && !finalized && rows.length > 0,
      canPublish: manager && !yearClosed && rows.some((r) => r.finalizedAt && !r.publishedAt),
      canEnterSummer: manager && summerOpen && period.semesterId === null && rows.some((r) => r.finalizedAt && PENDING_OUTCOMES.includes(r.initialOutcome!)),
      subjects,
      rows: rows.map((r) => this.alignRow(r, subjects, marks.get(r.studentId) ?? null)),
      note: RANKING_NOTE,
      formulaNote: SCORE_FORMULA_NOTE,
    };
  }

  // Học sinh: chỉ các kỳ đã chốt và công bố, đọc từ bản chụp. Chọn được năm trước của chính em (bước 35).
  async mine(actor: AuthUser, q: YearQuery = {}): Promise<MyTermResultsDto> {
    await scoreAccess(this.prisma, actor, { kind: 'student', studentId: BigInt(actor.id), schoolYearId: null }, { views: ['SELF'], message: 'Chỉ học sinh xem được kết quả học tập của em' });
    await this.views.limitReadsFor(actor);
    const sid = BigInt(actor.id);
    const view = await resolveViewYear(this.prisma, actor, q.schoolYearId);
    const [user, year] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: sid }, include: { studentProfile: true } }),
      view.year ? this.prisma.schoolYear.findUnique({ where: { id: BigInt(view.year.id) }, include: { semesters: { orderBy: { number: 'asc' } } } }) : null,
    ]);
    const base = { studentCode: user?.studentProfile?.studentCode ?? '', fullName: user?.fullName ?? '', note: RANKING_NOTE, years: view.years };
    if (!year) return { ...base, schoolYearId: null, schoolYearName: null, periods: [] };
    const snaps = await this.prisma.termResult.findMany({ where: { studentId: sid, schoolYearId: year.id, publishedAt: { not: null } } });
    const order = (s: Snapshot) => (s.semesterId === null ? 99 : (year.semesters.find((x) => x.id === s.semesterId)?.number ?? 0));
    return {
      ...base,
      schoolYearId: year.id.toString(),
      schoolYearName: year.name,
      periods: snaps
        .sort((a, b) => order(a) - order(b))
        .map((s) => this.periodItem(s.semesterId, year.semesters, this.fromSnapshot(s))),
    };
  }

  // Chủ nhiệm lớp của học sinh ở năm đang xem, hoặc BGH: mọi kỳ của năm đó (bản chụp nếu đã chốt, không thì tính lại).
  async student(actor: AuthUser, studentId: string, q: YearQuery = {}): Promise<MyTermResultsDto> {
    this.assertAnyRole(actor);
    const sid = parseId(studentId);
    const year = await this.prisma.schoolYear.findFirst({
      where: q.schoolYearId ? { id: parseId(q.schoolYearId) } : { isCurrent: true },
      include: { semesters: { orderBy: { number: 'asc' } } },
    });
    await scoreAccess(
      this.prisma,
      actor,
      { kind: 'student', studentId: sid, schoolYearId: year?.id ?? null },
      { views: ['PRINCIPAL', 'HOMEROOM'], message: 'Bạn chỉ xem được kết quả của học sinh lớp mình chủ nhiệm' },
    );
    const user = await this.prisma.user.findUnique({ where: { id: sid }, include: { studentProfile: true } });
    if (!user?.studentProfile) throw new NotFoundException('Học sinh không tồn tại');
    await this.views.limitReadsFor(actor);
    const base = { studentCode: user.studentProfile.studentCode, fullName: user.fullName, note: RANKING_NOTE, years: [] };
    if (!year) return { ...base, schoolYearId: null, schoolYearName: null, periods: [] };

    const rules = await this.currentRules();
    const snaps = await this.prisma.termResult.findMany({ where: { studentId: sid, schoolYearId: year.id } });
    const periods: MyTermResultsDto['periods'] = [];
    for (const semesterId of [...year.semesters.map((s) => s.id), null]) {
      const snap = snaps.find((s) => s.semesterId === semesterId);
      let row: TermRow | null = snap ? this.fromSnapshot(snap) : null;
      if (!row) {
        const end = semesterId === null ? year.endDate : year.semesters.find((s) => s.id === semesterId)!.endDate;
        const placement = (await placementsAt(this.prisma, year.id, end, { studentIds: [sid] })).get(sid.toString());
        const cls = placement ? await this.classInfo(placement.classId) : null;
        row = cls ? ((await this.compute(cls, semesterId, rules, [sid]))[0] ?? null) : null;
      }
      if (row) periods.push(this.periodItem(semesterId, year.semesters, row));
    }
    return { ...base, schoolYearId: year.id.toString(), schoolYearName: year.name, periods };
  }

  // Tổng kết khối/trường (BGH): số lượng và tỉ lệ từng mức, kết quả cuối năm, danh hiệu.
  async summary(actor: AuthUser, q: SummaryQuery): Promise<TermSummaryDto> {
    assertPermission(actor, 'score:read:all');
    const view = await resolveViewYear(this.prisma, actor, q.schoolYearId);
    if (!view.year) throw new NotFoundException('Chưa có năm học hiện hành');
    const year = await this.prisma.schoolYear.findUniqueOrThrow({ where: { id: BigInt(view.year.id) } });
    const yearClosed = view.year.closed;
    const period = await this.period(year.id, q.semesterId);
    await this.views.limitReadsFor(actor);
    const classes = await this.prisma.schoolClass.findMany({
      where: { schoolYearId: year.id, grade: q.gradeLevel ? { level: q.gradeLevel } : undefined },
      include: { grade: true, homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT } },
      orderBy: CLASS_ORDER,
    });
    const blockedClasses: TermBlockedClassDto[] = [];
    const school = this.group('school', 'Toàn trường', null, null);
    const byGrade = new Map<number, TermSummaryGroupDto>();
    const byClass: TermSummaryGroupDto[] = [];
    const students: TermSummaryStudentDto[] = [];
    for (const c of classes) {
      const cls: ClassInfo = { id: c.id, schoolYearId: c.schoolYearId, name: className(c), gradeLevel: c.grade.level };
      const rows = await this.classRows(cls, period.semesterId);
      const classGroup = this.group(`c:${c.id}`, className(c), c.grade.level, c.id.toString());
      const gradeGroup = byGrade.get(c.grade.level) ?? this.group(`g:${c.grade.level}`, `Khối ${c.grade.level}`, c.grade.level, null);
      byGrade.set(c.grade.level, gradeGroup);
      for (const r of rows) {
        for (const g of [school, gradeGroup, classGroup]) this.count(g, r);
        if (period.semesterId === null && (r.title || (r.outcome !== 'LEN_LOP' && r.outcome !== 'HOAN_THANH'))) {
          students.push({
            studentId: r.studentId,
            studentCode: r.studentCode,
            fullName: r.fullName,
            classId: c.id.toString(),
            className: className(c),
            gradeLevel: c.grade.level,
            learning: r.learning,
            conduct: r.conduct,
            outcome: r.outcome,
            title: r.title,
          });
        }
      }
      byClass.push(classGroup);
      const blocked = yearClosed ? null : this.blockedBy(c, rows);
      if (blocked) blockedClasses.push({ classId: c.id.toString(), className: className(c), gradeLevel: c.grade.level, ...blocked });
    }
    const year2 = await this.prisma.semester.findMany({ where: { schoolYearId: year.id }, orderBy: { number: 'asc' }, include: { scoreLock: true } });
    const manager = can(actor, 'assessment:manage');
    return {
      schoolYearId: year.id.toString(),
      schoolYearName: year.name,
      yearClosed,
      years: view.years,
      semesterId: period.semesterId?.toString() ?? null,
      periodName: period.name,
      locked: period.locked,
      semesters: year2.map((s) => ({ id: s.id.toString(), name: semesterName(s), locked: !!s.scoreLock })),
      canFinalize: manager && !yearClosed && period.locked && school.finalized < school.students,
      canPublish: manager && !yearClosed && school.published < school.finalized,
      school,
      byGrade: [...byGrade.values()].sort((a, b) => a.gradeLevel! - b.gradeLevel!),
      byClass: byClass.sort((a, b) => a.gradeLevel! - b.gradeLevel! || a.label.localeCompare(b.label, 'vi')),
      students: students.sort((a, b) => a.className.localeCompare(b.className, 'vi') || byVietnameseName(a.fullName, b.fullName)),
      blockedClasses,
      note: RANKING_NOTE,
    };
  }

  // ───────────── Chốt, công bố, kết quả sau hè (BGH) ─────────────

  // Chốt: lưu bản chụp cho mọi học sinh chưa có của các lớp (theo khối hoặc toàn trường). Học kỳ phải đã khoá sổ.
  async finalize(actor: AuthUser, input: FinalizeInput, ip?: string): Promise<TermActionResultDto> {
    assertPermission(actor, 'assessment:manage');
    const year = await this.currentYear();
    const period = await this.period(year.id, input.semesterId ?? undefined);
    if (!period.locked) {
      throw new ConflictException(
        period.semesterId === null ? 'Cần khoá sổ cả hai học kỳ trước khi chốt tổng kết cả năm' : `Cần khoá sổ ${period.name} trước khi chốt tổng kết`,
      );
    }
    const rules = await this.currentRules();
    const classes = (await this.classesOf(year.id, input.gradeLevel)).filter((c) => !input.classId || c.id.toString() === input.classId);
    if (input.classId && classes.length === 0) throw new NotFoundException('Lớp không thuộc năm học hiện hành');
    const result: TermActionResultDto = { classes: 0, students: 0, insufficient: 0, noHomeroom: [] };
    const homerooms = new Map(
      (
        await this.prisma.schoolClass.findMany({
          where: { id: { in: classes.map((c) => c.id) } },
          select: { id: true, homeroomTeacherId: true, homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT } },
        })
      ).map((c) => [c.id.toString(), c]),
    );
    for (const cls of classes) {
      const done = new Set(
        (await this.prisma.termResult.findMany({ where: { classId: cls.id, schoolYearId: year.id, semesterId: period.semesterId }, select: { studentId: true } })).map(
          (r) => r.studentId.toString(),
        ),
      );
      const rows = (await this.compute(cls, period.semesterId, rules)).filter((r) => !done.has(r.studentId));
      if (rows.length === 0) continue;
      await this.prisma.$transaction(async (tx) => {
        for (const r of rows) {
          const fields = this.fields(r);
          const created = await tx.termResult.create({
            data: {
              ...fields,
              schoolYearId: year.id,
              semesterId: period.semesterId,
              studentId: BigInt(r.studentId),
              classId: cls.id,
              rules: json(rules),
              finalizedBy: BigInt(actor.id),
            },
          });
          await tx.termResultHistory.create({
            data: { termResultId: created.id, version: 1, snapshot: json(fields), source: 'FINALIZE', changedBy: BigInt(actor.id) },
          });
        }
      });
      result.classes++;
      result.students += rows.length;
      result.insufficient += rows.filter((r) => r.learning === null || r.conduct === null || (period.semesterId === null && r.outcome === null)).length;
      const blocked = this.blockedBy(homerooms.get(cls.id.toString())!, rows);
      if (blocked) result.noHomeroom.push({ className: cls.name, problemText: blocked.problemText, missingConduct: blocked.missingConduct });
    }
    // Audit chỉ lớp, kỳ, số lượng (không tên chủ nhiệm).
    const { noHomeroom, ...counts } = result;
    await this.record(actor, 'term.finalize', ip, {
      period: period.name,
      gradeLevel: input.gradeLevel ?? null,
      classId: input.classId ?? null,
      ...counts,
      noHomeroomClasses: noHomeroom.length,
    });
    return result;
  }

  // Công bố bản đã chốt cho học sinh (theo lớp, khối hoặc toàn trường). Thông báo kênh web, không kèm kết quả.
  async publish(actor: AuthUser, input: PublishInput, ip?: string): Promise<TermActionResultDto> {
    assertPermission(actor, 'assessment:manage');
    const year = await this.currentYear();
    const period = await this.period(year.id, input.semesterId ?? undefined);
    const classIds = input.classId ? [parseId(input.classId)] : (await this.classesOf(year.id, input.gradeLevel)).map((c) => c.id);
    const where: Prisma.TermResultWhereInput = { schoolYearId: year.id, semesterId: period.semesterId, classId: { in: classIds }, publishedAt: null };
    const pending = await this.prisma.termResult.findMany({ where, select: { studentId: true, classId: true } });
    if (pending.length === 0) {
      const finalized = await this.prisma.termResult.count({ where: { ...where, publishedAt: undefined } });
      throw new ConflictException(finalized > 0 ? 'Tổng kết đã được công bố' : `Chưa chốt tổng kết ${period.name}`);
    }
    await this.prisma.termResult.updateMany({ where, data: { publishedAt: new Date() } });
    await this.notifications.notify(
      pending.map((p) => ({
        userId: p.studentId,
        title: `Đã có kết quả tổng kết ${period.label}`,
        body: `Nhà trường đã công bố kết quả tổng kết ${period.label} năm học ${period.schoolYearName}. Xem ở mục Điểm của em.`,
      })),
      'web',
    );
    const result = { classes: new Set(pending.map((p) => p.classId.toString())).size, students: pending.length, insufficient: 0, noHomeroom: [] };
    await this.record(actor, 'term.publish', ip, { period: period.name, classId: input.classId ?? null, gradeLevel: input.gradeLevel ?? null, classes: result.classes, students: result.students, insufficient: 0 });
    return result;
  }

  // Kết quả sau hè của một học sinh (BGH): điểm kiểm tra lại các môn được kiểm tra lại, kết quả rèn luyện hè.
  async saveSummer(actor: AuthUser, studentId: string, input: SummerInput, ip?: string): Promise<TermStudentResultDto> {
    assertPermission(actor, 'assessment:manage');
    const sid = parseId(studentId);
    // Năm của bản tổng kết: năm được chọn, năm hiện hành, hoặc (sau khi chuyển năm học) năm gần nhất của em.
    const snap = input.schoolYearId
      ? await this.prisma.termResult.findFirst({ where: { studentId: sid, schoolYearId: parseId(input.schoolYearId), semesterId: null } })
      : ((await this.prisma.termResult.findFirst({ where: { studentId: sid, schoolYear: { isCurrent: true }, semesterId: null } })) ??
        (await this.prisma.termResult.findFirst({ where: { studentId: sid, semesterId: null }, orderBy: { schoolYear: { startDate: 'desc' } } })));
    if (!snap) throw new NotFoundException('Học sinh chưa có tổng kết cả năm đã chốt');
    // Ngoại lệ có chủ đích của "năm cũ chỉ đọc": thi lại, rèn luyện hè diễn ra sau khi chuyển năm học (bước 35).
    await assertYearOpen(this.prisma, snap.schoolYearId, { kind: 'summer' });
    const current = this.fromSnapshot(snap);
    const initial = current.initialOutcome;
    if (!PENDING_OUTCOMES.includes(initial!)) throw new ConflictException('Học sinh không thuộc diện kiểm tra lại hoặc rèn luyện trong hè');
    if (input.retest !== null && !needsRetest(initial)) throw new BadRequestException('Học sinh không thuộc diện kiểm tra lại');
    if (input.summer !== null && !needsSummer(initial)) throw new BadRequestException('Học sinh không thuộc diện rèn luyện trong hè');

    const data = snap.data as unknown as SnapshotData;
    let retest: RetestEntry[] | null = null;
    if (input.retest !== null) {
      if (input.retest.length === 0) throw new BadRequestException('Cần nhập ít nhất một môn kiểm tra lại');
      const seen = new Set<string>();
      retest = input.retest.map((r) => {
        const sub = data.subjects.find((s) => s.subjectId === r.subjectId);
        if (!sub || !sub.retestEligible) throw new BadRequestException('Chỉ kiểm tra lại môn có điểm trung bình cả năm dưới mốc hoặc môn nhận xét Chưa đạt');
        if (seen.has(r.subjectId)) throw new BadRequestException(`Môn ${sub.subjectName} nhập hai lần`);
        seen.add(r.subjectId);
        if (sub.gradingType === 'COMMENT') {
          const v = parseVerdict(r.value);
          if (!v.ok || v.value === null) throw new BadRequestException(`${sub.subjectName}: ${v.ok ? 'cần ghi Đ hoặc CĐ' : v.error}`);
          return { subjectId: r.subjectId, value: null, verdict: v.value };
        }
        const v = parseScore(r.value);
        if (!v.ok || v.value === null) throw new BadRequestException(`${sub.subjectName}: ${v.ok ? 'cần nhập điểm' : v.error}`);
        return { subjectId: r.subjectId, value: v.value, verdict: null };
      });
    }
    const rules = snap.rules as unknown as UsedRules;
    const next = this.applySummer(current, retest, input.summer, rules, (await this.classInfo(snap.classId))!.gradeLevel === FINAL_GRADE);
    await this.write(snap, next, 'SUMMER', actor.id, input.reason?.trim() || null);
    await this.record(actor, 'term.summer', ip, {
      class: data.className,
      student: data.studentCode,
      retestSubjects: retest?.length ?? 0,
      summer: input.summer !== null,
    });
    const updated = await this.prisma.termResult.findUniqueOrThrow({ where: { id: snap.id } });
    const row = this.fromSnapshot(updated);
    return this.alignRow(row, this.columns([row]), null);
  }

  // Tính lại bản chụp đã chốt của các em (học kỳ của đợt/rèn luyện và cả năm) theo quy tắc lúc chốt.
  // Gọi sau khi duyệt điều chỉnh điểm hoặc lưu rèn luyện trong thời gian BGH mở lại. Trả số bản chụp đã đổi.
  async refresh(studentIds: bigint[], semesterId: bigint, source: 'ADJUST' | 'CONDUCT', actorId: string, reason: string | null): Promise<number> {
    return (await this.refreshDetailed(studentIds, semesterId, source, actorId, reason)).changed;
  }

  // Như refresh, trả thêm em có bản chụp ĐÃ CÔNG BỐ bị đổi (để báo em, không kèm kết quả).
  async refreshDetailed(
    studentIds: bigint[],
    semesterId: bigint,
    source: 'ADJUST' | 'CONDUCT' | 'CANCEL',
    actorId: string,
    reason: string | null,
  ): Promise<{ changed: number; publishedStudentIds: bigint[] }> {
    const out = { changed: 0, publishedStudentIds: [] as bigint[] };
    if (studentIds.length === 0) return out;
    for (const { snap, next } of await this.recomputed(studentIds, semesterId, [])) {
      if (await this.write(snap, next, source, actorId, reason)) {
        out.changed++;
        if (snap.publishedAt && !out.publishedStudentIds.includes(snap.studentId)) out.publishedStudentIds.push(snap.studentId);
      }
    }
    return out;
  }

  // Xem trước khi huỷ đợt (bước 36): tính lại bản chụp đã chốt như thể đợt đã bị huỷ, không ghi gì.
  async cancelImpact(assessmentId: bigint, semesterId: bigint, studentIds: bigint[]) {
    const finalized = new Set<string>();
    const changed = new Set<string>();
    const insufficient = new Set<string>();
    const published = new Set<string>();
    for (const { snap, next } of await this.recomputed(studentIds, semesterId, [assessmentId])) {
      const id = snap.studentId.toString();
      finalized.add(id);
      const before = this.fromSnapshot(snap);
      const year = snap.semesterId === null;
      if (before.learning !== next.learning || (year && before.outcome !== next.outcome)) {
        changed.add(id);
        if (snap.publishedAt) published.add(id);
      }
      if (before.learning !== null && next.learning === null) insufficient.add(id);
    }
    return { finalizedStudents: finalized.size, changedResults: changed.size, becomeInsufficient: insufficient.size, publishedResults: published.size };
  }

  // Bản chụp đã chốt (học kỳ của đợt và cả năm) của các em, kèm kết quả tính lại theo quy tắc lúc chốt.
  private async recomputed(studentIds: bigint[], semesterId: bigint, excludeAssessmentIds: bigint[]) {
    if (studentIds.length === 0) return [];
    const semester = await this.prisma.semester.findUnique({ where: { id: semesterId } });
    if (!semester) return [];
    const snaps = await this.prisma.termResult.findMany({
      where: { studentId: { in: studentIds }, OR: [{ semesterId }, { schoolYearId: semester.schoolYearId, semesterId: null }] },
    });
    const out: { snap: Snapshot; next: TermRow }[] = [];
    for (const snap of snaps) {
      const cls = await this.classInfo(snap.classId);
      if (!cls) continue;
      const rules = snap.rules as unknown as UsedRules;
      const [fresh] = await this.compute(cls, snap.semesterId, rules, [snap.studentId], excludeAssessmentIds);
      if (!fresh) continue;
      const data = snap.data as unknown as SnapshotData;
      out.push({ snap, next: snap.semesterId === null ? this.applySummer(fresh, data.retest, snap.summerResult, rules, cls.gradeLevel === FINAL_GRADE) : fresh });
    }
    return out;
  }

  // Đã chốt tổng kết học kỳ của lớp chưa (rèn luyện lưu sau khi chốt phải cập nhật bản chụp).
  async isFinalized(classId: bigint, semesterId: bigint): Promise<boolean> {
    return (await this.prisma.termResult.count({ where: { classId, semesterId } })) > 0;
  }

  // ───────────── Xuất Excel ─────────────

  async exportClass(actor: AuthUser, classId: string, q: PeriodQuery, ip?: string): Promise<{ file: Buffer; filename: string }> {
    this.assertAnyRole(actor);
    await this.views.limitExportsFor(actor);
    const t = await this.classResults(actor, classId, q);
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Tổng kết');
    const year = t.semesterId === null;
    sheet.addRow([safeCell(`Tổng kết ${year ? 'cả năm' : t.periodName} – lớp ${t.className} – ${t.schoolYearName}${t.finalized ? '' : ' (chưa chốt)'}`)]);
    sheet.addRow([
      'STT',
      'Mã HS',
      'Họ và tên',
      ...t.subjects.map((s) => safeCell(s.name)),
      'Học tập',
      'Rèn luyện',
      'Nghỉ có phép',
      'Nghỉ không phép',
      ...(year ? ['Kết quả', 'Danh hiệu'] : []),
      'Ghi chú',
    ]);
    t.rows.forEach((r, i) =>
      sheet.addRow([
        i + 1,
        safeCell(r.studentCode),
        safeCell(r.fullName),
        ...r.subjects.map((s) => {
          if (!s || s.exempt) return s?.exempt ? 'Miễn' : '';
          if (s.gradingType === 'COMMENT') return s.verdict ? SCORE_VERDICT_SHORT[s.verdict] : '';
          return s.average === null ? '' : s.provisional ? `${formatScore(s.average)} (tạm tính)` : s.average;
        }),
        r.learning ? RESULT_LEVEL_NAMES[r.learning] : 'Chưa đủ dữ liệu',
        r.conduct ? RESULT_LEVEL_NAMES[r.conduct] : 'Chưa đánh giá',
        r.absences?.excused ?? '',
        r.absences?.unexcused ?? '',
        ...(year ? [r.outcome ? YEAR_OUTCOME_NAMES[r.outcome] : '', r.title ? STUDENT_TITLE_NAMES[r.title] : ''] : []),
        safeCell([...r.learningReasons, ...r.outcomeReasons].join('; ')),
      ]),
    );
    sheet.addRow([]);
    sheet.addRow([safeCell(t.note)]);
    await this.record(actor, 'term.export', ip, { kind: 'class', class: t.className, period: t.periodName, rows: t.rows.length });
    return { file: Buffer.from(await wb.xlsx.writeBuffer()), filename: `tong-ket-lop-${t.classId}-${t.semesterId ?? 'ca-nam'}.xlsx` };
  }

  async exportSummary(actor: AuthUser, q: SummaryQuery, ip?: string): Promise<{ file: Buffer; filename: string }> {
    assertPermission(actor, 'score:read:all');
    await this.views.limitExportsFor(actor);
    const s = await this.summary(actor, q);
    const year = s.semesterId === null;
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Tổng kết');
    sheet.addRow([safeCell(`Tổng kết ${year ? 'cả năm' : s.periodName} – ${s.schoolYearName}`)]);
    sheet.addRow([
      'Nhóm',
      'Sĩ số',
      ...RESULT_LEVELS.map((l) => `Học tập ${RESULT_LEVEL_NAMES[l]}`),
      'Học tập chưa đủ dữ liệu',
      ...RESULT_LEVELS.map((l) => `Rèn luyện ${RESULT_LEVEL_NAMES[l]}`),
      'Chưa đánh giá rèn luyện',
      ...(year ? [...YEAR_OUTCOMES.map((o) => YEAR_OUTCOME_NAMES[o]), ...STUDENT_TITLES.map((t) => STUDENT_TITLE_NAMES[t])] : []),
    ]);
    for (const g of [s.school, ...s.byGrade, ...s.byClass]) {
      sheet.addRow([
        safeCell(g.label),
        g.students,
        ...RESULT_LEVELS.map((l) => g.learning[l]),
        g.learning.NONE,
        ...RESULT_LEVELS.map((l) => g.conduct[l]),
        g.conduct.NONE,
        ...(year ? [...YEAR_OUTCOMES.map((o) => g.outcomes[o]), ...STUDENT_TITLES.map((t) => g.titles[t])] : []),
      ]);
    }
    if (year && s.students.length) {
      const list = wb.addWorksheet('Danh sách');
      list.addRow(['Lớp', 'Mã HS', 'Họ và tên', 'Học tập', 'Rèn luyện', 'Kết quả', 'Danh hiệu']);
      for (const st of s.students) {
        list.addRow([
          safeCell(st.className),
          safeCell(st.studentCode),
          safeCell(st.fullName),
          st.learning ? RESULT_LEVEL_NAMES[st.learning] : '',
          st.conduct ? RESULT_LEVEL_NAMES[st.conduct] : '',
          st.outcome ? YEAR_OUTCOME_NAMES[st.outcome] : '',
          st.title ? STUDENT_TITLE_NAMES[st.title] : '',
        ]);
      }
    }
    sheet.addRow([]);
    sheet.addRow([safeCell(s.note)]);
    await this.record(actor, 'term.export', ip, { kind: 'summary', period: s.periodName, gradeLevel: q.gradeLevel ?? null });
    return { file: Buffer.from(await wb.xlsx.writeBuffer()), filename: `tong-ket-${s.semesterId ?? 'ca-nam'}${q.gradeLevel ? `-khoi-${q.gradeLevel}` : ''}.xlsx` };
  }

  // ───────────── Tính toán ─────────────

  // Kết quả tổng kết tính lại cho học sinh của một lớp lúc cuối kỳ (hàm thuần ở @pvh/shared).
  private async compute(cls: ClassInfo, semesterId: bigint | null, rules: UsedRules, only?: bigint[], excludeAssessmentIds: bigint[] = []): Promise<TermRow[]> {
    const facts = await this.views.termFacts(cls, semesterId, rules.ranking, rules.formula, only, excludeAssessmentIds);
    if (facts.length === 0) return [];
    const semesters = await this.prisma.semester.findMany({ where: { schoolYearId: cls.schoolYearId }, orderBy: { number: 'asc' } });
    const ratings = await this.prisma.conductRating.findMany({
      where: { studentId: { in: facts.map((f) => f.id) }, semesterId: semesterId ? semesterId : { in: semesters.map((s) => s.id) } },
    });
    const ratingOf = (studentId: bigint, semId: bigint | null | undefined) => ratings.find((r) => r.studentId === studentId && r.semesterId === semId) ?? null;
    const year = semesterId === null;
    return facts.map((f): TermRow => {
      const subjects: TermSubjectResultDto[] = f.subjects.map((s) => ({
        subjectId: s.subjectId.toString(),
        subjectCode: s.code,
        subjectName: s.name,
        gradingType: s.gradingType,
        average: s.average,
        verdict: s.verdict,
        provisional: s.provisional,
        missing: s.missing,
        exempt: s.exempt,
        retestEligible: year && retestEligible(s, rules.ranking),
        retest: null,
      }));
      const learning = classifyLearning(subjects.map(toInput), rules.ranking);
      const base = {
        studentId: f.id.toString(),
        studentCode: f.code,
        fullName: f.fullName,
        classId: cls.id.toString(),
        className: cls.name,
        subjects,
        learning: learning.level,
        learningReasons: learning.reasons,
        relearning: null,
        summer: null,
        retestDone: false,
        finalizedAt: null,
        publishedAt: null,
      };
      if (!year) {
        const r = ratingOf(f.id, semesterId);
        return {
          ...base,
          conduct: r?.level ?? null,
          conductComment: r?.comment ?? null,
          absences: r ? { excused: r.absencesExcused, unexcused: r.absencesUnexcused } : null,
          outcome: null,
          initialOutcome: null,
          outcomeReasons: [],
          title: null,
        };
      }
      const [r1, r2] = semesters.map((s) => ratingOf(f.id, s.id));
      const conduct = yearConduct(r1?.level ?? null, r2?.level ?? null, rules.ranking);
      const absences = r1 && r2 ? { excused: r1.absencesExcused + r2.absencesExcused, unexcused: r1.absencesUnexcused + r2.absencesUnexcused } : null;
      const outcome = yearOutcome(
        { learning: learning.level, conduct, absences: absences ? absences.excused + absences.unexcused : null, finalGrade: cls.gradeLevel === FINAL_GRADE },
        rules.ranking,
      );
      const averages = subjects.filter((s) => s.gradingType === 'SCORE' && !s.exempt && s.average !== null).map((s) => s.average!);
      return {
        ...base,
        conduct,
        conductComment: null,
        absences,
        outcome: outcome.outcome,
        initialOutcome: outcome.outcome,
        outcomeReasons: outcome.reasons,
        title: studentTitle({ learning: learning.level, conduct, yearAverages: averages }, rules.ranking),
      };
    });
  }

  // Áp kết quả sau hè lên kết quả cả năm: điểm kiểm tra lại thay kết quả cả năm của môn đó khi xếp loại lại.
  private applySummer(
    row: TermRow,
    retest: RetestEntry[] | null,
    summer: ScoreVerdict | null,
    rules: UsedRules,
    finalGrade: boolean,
  ): TermRow {
    const initial = row.initialOutcome;
    const byId = new Map((retest ?? []).map((r) => [r.subjectId, r]));
    const subjects = row.subjects.map((s) => {
      const r = byId.get(s.subjectId);
      return { ...s, retest: r ? { value: r.value, verdict: r.verdict } : null };
    });
    const relearn = retest ? relearning(subjects.map((s) => ({ ...toInput(s), subjectId: s.subjectId })), retest, rules.ranking) : null;
    const after = summerOutcome(initial, { relearning: relearn?.level ?? null, summer }, finalGrade);
    return {
      ...row,
      subjects,
      relearning: relearn?.level ?? null,
      summer,
      retestDone: retest !== null,
      outcome: after.outcome,
      outcomeReasons: PENDING_OUTCOMES.includes(initial!) ? after.reasons : row.outcomeReasons,
    };
  }

  // Bước 52: lớp không có chủ nhiệm hoạt động mà còn em chưa chốt thiếu rèn luyện → không ai nhập được (chỉ chủ nhiệm đánh giá).
  private blockedBy(cls: HomeroomFacts, rows: TermRow[]): { problem: HomeroomProblem; problemText: string; missingConduct: number } | null {
    const problem = homeroomProblem(cls);
    if (!problem) return null;
    const missingConduct = rows.filter((r) => r.conduct === null && !r.finalizedAt).length;
    return missingConduct > 0 ? { problem, problemText: homeroomProblemText(cls)!, missingConduct } : null;
  }

  // Bản chụp (nếu đã chốt) hoặc kết quả tính lại của mọi học sinh lớp lúc cuối kỳ.
  private async classRows(cls: ClassInfo, semesterId: bigint | null): Promise<TermRow[]> {
    const snaps = await this.prisma.termResult.findMany({ where: { classId: cls.id, schoolYearId: cls.schoolYearId, semesterId } });
    const done = new Set(snaps.map((s) => s.studentId.toString()));
    const live = (await this.compute(cls, semesterId, await this.currentRules())).filter((r) => !done.has(r.studentId));
    return [...snaps.map((s) => this.fromSnapshot(s)), ...live].sort((a, b) => byVietnameseName(a.fullName, b.fullName));
  }

  private fields(r: TermRow) {
    const data: SnapshotData = {
      studentCode: r.studentCode,
      fullName: r.fullName,
      className: r.className,
      subjects: r.subjects,
      learningReasons: r.learningReasons,
      conductComment: r.conductComment,
      absences: r.absences,
      outcomeReasons: r.outcomeReasons,
      relearning: r.relearning,
      retest: r.subjects.some((s) => s.retest) || r.retestDone
        ? r.subjects.filter((s) => s.retest).map((s) => ({ subjectId: s.subjectId, value: s.retest!.value, verdict: s.retest!.verdict }))
        : null,
    };
    return {
      learning: r.learning,
      conduct: r.conduct,
      absences: r.absences ? r.absences.excused + r.absences.unexcused : null,
      initialOutcome: r.initialOutcome,
      outcome: r.outcome,
      title: r.title,
      summerResult: r.summer,
      data: json(data),
    };
  }

  // Ghi phiên bản mới của bản chụp nếu có thay đổi; luôn thêm một dòng lịch sử.
  private async write(snap: Snapshot, next: TermRow, source: 'ADJUST' | 'CONDUCT' | 'SUMMER' | 'CANCEL', actorId: string, reason: string | null): Promise<boolean> {
    const fields = this.fields(next);
    const before = { ...this.fields(this.fromSnapshot(snap)) };
    if (JSON.stringify(before) === JSON.stringify(fields)) return false;
    const version = snap.version + 1;
    await this.prisma.$transaction(async (tx) => {
      const done = await tx.termResult.updateMany({ where: { id: snap.id, version: snap.version }, data: { ...fields, version } });
      if (done.count === 0) throw new ConflictException('Tổng kết vừa được cập nhật ở nơi khác, hãy tải lại');
      await tx.termResultHistory.create({
        data: { termResultId: snap.id, version, snapshot: json(fields), source, reason, changedBy: BigInt(actorId) },
      });
    });
    return true;
  }

  private fromSnapshot(s: Snapshot): TermRow {
    const d = s.data as unknown as SnapshotData;
    return {
      studentId: s.studentId.toString(),
      studentCode: d.studentCode,
      fullName: d.fullName,
      classId: s.classId.toString(),
      className: d.className,
      subjects: d.subjects,
      learning: s.learning,
      learningReasons: d.learningReasons,
      conduct: s.conduct,
      conductComment: d.conductComment,
      absences: d.absences,
      outcome: s.outcome,
      initialOutcome: s.initialOutcome,
      outcomeReasons: d.outcomeReasons,
      title: s.title,
      relearning: d.relearning,
      summer: s.summerResult,
      retestDone: d.retest !== null,
      finalizedAt: s.finalizedAt.toISOString(),
      publishedAt: s.publishedAt?.toISOString() ?? null,
    };
  }

  // ───────────── Nội bộ ─────────────

  private assertAnyRole(actor: AuthUser): void {
    if (!can(actor, 'score:enter') && !can(actor, 'score:read:all')) assertPermission(actor, 'score:read:all');
  }

  private async currentRules(): Promise<UsedRules> {
    const [ranking, formula] = await Promise.all([this.calendar.ranking(), this.calendar.formula()]);
    return { ranking, formula };
  }

  // Năm học `schoolYearId` là năm đi của lần chuyển năm đang có hiệu lực (năm liền trước năm hiện hành).
  private async summerYearOpen(schoolYearId: bigint): Promise<boolean> {
    try {
      await assertYearOpen(this.prisma, schoolYearId, { kind: 'summer' });
      return true;
    } catch {
      return false;
    }
  }

  private async currentYear() {
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new NotFoundException('Chưa có năm học hiện hành');
    return year;
  }

  // Kỳ tổng kết: một học kỳ của năm học, hoặc cả năm (semesterId bỏ trống). locked: đã khoá sổ (cả năm: mọi học kỳ).
  private async period(schoolYearId: bigint, semesterId?: string) {
    const year = await this.prisma.schoolYear.findUniqueOrThrow({
      where: { id: schoolYearId },
      include: { semesters: { orderBy: { number: 'asc' }, include: { scoreLock: true } } },
    });
    if (semesterId) {
      const sem = year.semesters.find((s) => s.id.toString() === semesterId);
      if (!sem) throw new BadRequestException('Học kỳ không thuộc năm học');
      return { semesterId: sem.id, name: semesterName(sem), label: semesterName(sem), schoolYearName: year.name, locked: !!sem.scoreLock };
    }
    return { semesterId: null, name: 'Cả năm', label: 'cả năm', schoolYearName: year.name, locked: year.semesters.length > 0 && year.semesters.every((s) => !!s.scoreLock) };
  }

  private async classInfo(classId: bigint): Promise<ClassInfo | null> {
    const c = await this.prisma.schoolClass.findUnique({ where: { id: classId }, include: { grade: true } });
    return c ? { id: c.id, schoolYearId: c.schoolYearId, name: className(c), gradeLevel: c.grade.level } : null;
  }

  private async classesOf(schoolYearId: bigint, gradeLevel?: number): Promise<ClassInfo[]> {
    const rows = await this.prisma.schoolClass.findMany({
      where: { schoolYearId, grade: gradeLevel ? { level: gradeLevel } : undefined },
      include: { grade: true },
      orderBy: CLASS_ORDER,
    });
    return rows.map((c) => ({ id: c.id, schoolYearId: c.schoolYearId, name: className(c), gradeLevel: c.grade.level }));
  }

  // Em đã rời lớp sau cuối kỳ (chuyển lớp, nghỉ học): vẫn trong bảng của kỳ đó, có đánh dấu.
  private async marks(cls: ClassInfo, studentIds: bigint[]): Promise<Map<string, RosterMarkDto>> {
    if (studentIds.length === 0) return new Map();
    const rows = await this.prisma.classEnrollment.findMany({
      where: { class: { schoolYearId: cls.schoolYearId }, studentId: { in: studentIds } },
      include: { class: { select: { ...CLASS_NAME_SELECT } } },
    });
    const result = new Map<string, RosterMarkDto>();
    // Năm đã kết thúc (bước 35): em học trọn năm (ra trường, rời trường sau cuối năm) không bị gắn nhãn.
    const closedEnd = (await closedYearName(this.prisma, cls.schoolYearId))
      ? ((await this.prisma.schoolYear.findUnique({ where: { id: cls.schoolYearId }, select: { endDate: true } }))?.endDate ?? null)
      : null;
    for (const e of rows) {
      const leftStatus = e.status !== 'STUDYING' && !(closedEnd && enrolledThroughYear(e, closedEnd)) ? e.status : null;
      const movedToClassName = e.classId !== cls.id ? className(e.class) : null;
      if (leftStatus || movedToClassName) {
        result.set(e.studentId.toString(), { leftStatus, leftAt: e.leftAt?.toISOString().slice(0, 10) ?? null, movedToClassName });
      }
    }
    return result;
  }

  private columns(rows: TermRow[]): TermSubjectColumnDto[] {
    const map = new Map<string, TermSubjectColumnDto>();
    for (const r of rows) {
      for (const s of r.subjects) {
        if (!map.has(s.subjectId)) map.set(s.subjectId, { id: s.subjectId, code: s.subjectCode, name: s.subjectName, gradingType: s.gradingType });
      }
    }
    return [...map.values()].sort(
      (a, b) => Number(a.gradingType === 'COMMENT') - Number(b.gradingType === 'COMMENT') || a.name.localeCompare(b.name, 'vi'),
    );
  }

  private alignRow(r: TermRow, columns: TermSubjectColumnDto[], mark: RosterMarkDto | null): TermStudentResultDto {
    const { classId: _classId, subjects, ...rest } = r;
    const byId = new Map(subjects.map((s) => [s.subjectId, s]));
    return { ...rest, mark, subjects: columns.map((c) => byId.get(c.id) ?? null) };
  }

  private periodItem(semesterId: bigint | null, semesters: { id: bigint; number: number }[], row: TermRow): MyTermResultsDto['periods'][number] {
    const subjects = this.columns([row]);
    return {
      semesterId: semesterId?.toString() ?? null,
      periodName: semesterId === null ? 'Cả năm' : periodSemesterName(semesters.find((s) => s.id === semesterId)),
      subjects,
      result: this.alignRow(row, subjects, null),
    };
  }

  private group(key: string, label: string, gradeLevel: number | null, classId: string | null): TermSummaryGroupDto {
    return {
      key,
      label,
      gradeLevel,
      classId,
      students: 0,
      finalized: 0,
      published: 0,
      learning: emptyLevels(),
      conduct: emptyLevels(),
      outcomes: { ...Object.fromEntries(YEAR_OUTCOMES.map((o) => [o, 0])), NONE: 0 } as Record<YearOutcome | 'NONE', number>,
      titles: Object.fromEntries(STUDENT_TITLES.map((t) => [t, 0])) as Record<StudentTitle, number>,
    };
  }

  private count(g: TermSummaryGroupDto, r: TermRow): void {
    g.students++;
    if (r.finalizedAt) g.finalized++;
    if (r.publishedAt) g.published++;
    g.learning[r.learning ?? 'NONE']++;
    g.conduct[r.conduct ?? 'NONE']++;
    g.outcomes[r.outcome ?? 'NONE']++;
    if (r.title) g.titles[r.title]++;
  }

  private record(actor: AuthUser, action: string, ip: string | undefined, params: Record<string, unknown>) {
    return this.audit.record({ userId: actor.id, channel: 'web', action, targetType: 'term_result', params, ok: true, ip });
  }
}

function toInput(s: TermSubjectResultDto): SubjectResultInput {
  return {
    name: s.subjectName,
    gradingType: s.gradingType,
    average: s.average,
    verdict: s.verdict,
    provisional: s.provisional,
    missing: s.missing,
    exempt: s.exempt,
  };
}

const periodSemesterName = (semester: { number: number } | undefined): string => (semester ? semesterName(semester) : '');
