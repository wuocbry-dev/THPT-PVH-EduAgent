import { BadRequestException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  bucketOf,
  formatScore,
  requiredRegularCount,
  SCORE_BUCKETS,
  SCORE_FORMULA_NOTE,
  SCORE_STATS_NOTE,
  SCORE_STATUS_NAMES,
  SCORE_VERDICT_SHORT,
  subjectAverage,
  subjectVerdict,
  yearAverage,
  yearVerdict,
  type AssessmentType,
  type GradingType,
  type RankingRules,
  type ClassSummaryDto,
  type GradebookColumnDto,
  type GradebookDto,
  type RosterMarkDto,
  type ScoreAverageDto,
  type ScoreAverageEntry,
  type ScoreFormula,
  type ScoreStatGroupDto,
  type ScoreStatsDto,
  type ScoreStatus,
  type ScoreVerdict,
  type ScoreView,
  type StudentReportDto,
  type StudentSubjectReportDto,
  type SubjectVerdictDto,
} from '@pvh/shared';
import ExcelJS from 'exceljs';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { enrolledThroughYear, placementsAt, studyingAt } from '../academic/enrollment.js';
import { closedYearName } from '../academic/school-year-guard.js';
import { resolveViewYear } from '../academic/viewable-years.js';
import { isHomeroomOf } from '../academic/homeroom.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { safeCell } from '../roster/excel.js';
import { vnToday } from '../timetable/timetable-dates.js';
import type { ClassSummaryQuery, GradebookQuery, StatsQuery } from './dto/score-views.dto.js';
import { assignmentCovers } from './score-rules.js';
import { effectiveDeadline, isLocked, ScoreCalendarService } from './score-calendar.service.js';
import { byVietnameseName, OUT_OF_SCOPE, ScoresService } from './scores.service.js';

// Số lần xem bảng điểm/thống kê và xuất Excel tối đa mỗi phút cho một tài khoản.
export const SCORE_READS_PER_MIN = 240;
export const SCORE_EXPORTS_PER_MIN = 20;

const TYPE_ORDER: Record<AssessmentType, number> = { THUONG_XUYEN: 0, GIUA_KY: 1, CUOI_KY: 2 };
const day = (d: Date) => d.toISOString().slice(0, 10);
const num = (v: { toString(): string } | null) => (v === null ? null : Number(v));
const pairKey = (a: bigint | string, b: bigint | string) => `${a}:${b}`;

// Một điểm đã lưu cùng thông tin đợt, dùng để tính ĐTB.
interface ScoreFact {
  assessmentId: bigint;
  code: string;
  type: AssessmentType;
  testDate: Date;
  subjectId: bigint;
  semesterId: bigint;
  studentId: bigint;
  classId: bigint;
  value: number | null;
  verdict: ScoreVerdict | null;
  status: ScoreStatus;
  note: string | null;
  published: boolean;
  cancelled: boolean; // đợt đã huỷ (bước 36): chỉ để tra cứu trong sổ điểm, không tính ĐTB
}

// Kết quả một môn của một học sinh trong một kỳ (học kỳ hoặc cả năm), dùng cho tổng kết (bước 34).
export interface TermSubjectFact {
  subjectId: bigint;
  code: string;
  name: string;
  gradingType: GradingType;
  average: number | null;
  verdict: ScoreVerdict | null;
  provisional: boolean;
  missing: string[];
  exempt: boolean; // được miễn mọi lần kiểm tra của môn trong kỳ: không tính khi xếp loại
}

export interface TermStudentFacts {
  id: bigint;
  code: string;
  fullName: string;
  classId: bigint; // lớp của em lúc cuối kỳ
  subjects: TermSubjectFact[];
}

// Một dòng học sinh của sổ điểm / bảng tổng hợp lớp.
interface RosterRow {
  id: bigint;
  code: string;
  fullName: string;
  inClass: boolean; // xếp ở lớp này tại thời điểm xem (cuối kỳ); false = đã chuyển sang lớp khác, còn điểm nhập ở lớp này
  placementClassId: bigint; // lớp của em lúc cuối kỳ (số tiết/tuần khi tính ĐTB)
  mark: RosterMarkDto | null;
}

interface Access {
  view: ScoreView;
  publishedOnly: boolean;
}

// Xem điểm theo vai trò (bước 19). Học sinh: chỉ điểm của mình, chỉ điểm đã công bố. Giáo viên bộ môn: lớp–môn mình được phân
// công (cả nháp). Giáo viên chủ nhiệm: mọi môn của lớp chủ nhiệm, chỉ điểm đã công bố. BGH (score:read:all): toàn trường.
// ADMIN không có quyền điểm nào nên luôn 403. Thống kê chỉ dùng điểm đã công bố. Không trang nào được cache công khai.
@Injectable()
export class ScoreViewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly limits: RateLimitService,
    private readonly scores: ScoresService,
    private readonly calendar: ScoreCalendarService,
  ) {}

  // ───────────── Sổ điểm một lớp–môn–học kỳ ─────────────

  async gradebook(actor: AuthUser, q: GradebookQuery): Promise<GradebookDto> {
    this.assertAnyScoreRole(actor);
    const [cls, subject, semester] = await Promise.all([
      this.prisma.schoolClass.findUnique({ where: { id: parseId(q.classId) } }),
      this.prisma.subject.findUnique({ where: { id: parseId(q.subjectId) } }),
      this.prisma.semester.findUnique({ where: { id: parseId(q.semesterId) }, include: { schoolYear: true } }),
    ]);
    const reader = can(actor, 'score:read:all');
    if (!cls || !subject || !semester || semester.schoolYearId !== cls.schoolYearId) {
      if (reader) throw new NotFoundException('Không tìm thấy lớp, môn hoặc học kỳ');
      throw new ForbiddenException(OUT_OF_SCOPE);
    }
    const access = await this.gradebookAccess(actor, cls.id, subject.id, semester);
    await this.limitReads(actor);

    const [acs, formula, rules, gates, former] = await Promise.all([
      this.prisma.assessmentClass.findMany({
        where: {
          classId: cls.id,
          assessment: { subjectId: subject.id, semesterId: semester.id },
          status: access.publishedOnly ? 'PUBLISHED' : undefined,
        },
        include: { assessment: true },
      }),
      this.calendar.formula(),
      this.calendar.ranking(),
      this.calendar.gates([semester.id]),
      // Học sinh đã rời lớp nhưng còn điểm nhập ở lớp này trong môn–học kỳ: vẫn hiện (mờ) để giữ lịch sử.
      this.prisma.score.findMany({
        where: { classId: cls.id, assessment: { subjectId: subject.id, semesterId: semester.id } },
        select: { studentId: true },
        distinct: ['studentId'],
      }),
    ]);
    const gate = gates.get(semester.id.toString());
    // Giáo viên dạy lớp–môn ở học kỳ này (bước 36: đổi giáo viên giữa năm tách phân công theo học kỳ).
    const teaching = await this.prisma.teachingAssignment.findFirst({
      where: { classId: cls.id, subjectId: subject.id, OR: [{ semesterId: semester.id }, { semesterId: null }] },
      orderBy: { semesterId: { sort: 'desc', nulls: 'last' } },
      select: { teacher: { select: { fullName: true } } },
    });
    const roster = await this.classRoster(cls, semester.endDate, former.map((f) => f.studentId));
    // Bước 36: sổ điểm vẫn hiện đợt đã huỷ (gạch ngang) để tra cứu; ĐTB, kết quả chỉ tính đợt đang dùng (`facts`).
    const allFacts = await this.studentSubjectFacts({
      studentIds: roster.map((r) => r.id),
      semesterIds: [semester.id],
      subjectIds: [subject.id],
      includeCancelled: true,
      publishedOnly: access.publishedOnly,
    });

    // Cột: đợt của lớp này, cộng đợt của lớp cũ mà học sinh chuyển đến đã có điểm (chỉ xem ở đây, nhãn "từ lớp …").
    const facts = allFacts.filter((f) => !f.cancelled);
    const own = new Set(acs.map((ac) => ac.assessmentId.toString()));
    const inClass = new Set(roster.filter((r) => r.inClass).map((r) => r.id.toString()));
    const foreign = new Map<string, ScoreFact>();
    for (const f of facts) {
      if (!own.has(f.assessmentId.toString()) && inClass.has(f.studentId.toString()) && !foreign.has(f.assessmentId.toString())) {
        foreign.set(f.assessmentId.toString(), f);
      }
    }
    const foreignAssessments = foreign.size
      ? await this.prisma.assessment.findMany({ where: { id: { in: [...foreign.values()].map((f) => f.assessmentId) } } })
      : [];
    const names = await this.classNames([...facts.map((f) => f.classId), ...roster.map((r) => r.placementClassId)]);
    const columnsSource = [
      ...acs.map((ac) => ({ assessment: ac.assessment, status: ac.status, fromClassName: null as string | null })),
      ...foreignAssessments.map((a) => {
        const f = foreign.get(a.id.toString())!;
        return { assessment: a, status: f.published ? ('PUBLISHED' as const) : ('DRAFT' as const), fromClassName: names.get(f.classId.toString()) ?? null };
      }),
    ].sort(
      (x, y) =>
        TYPE_ORDER[x.assessment.type] - TYPE_ORDER[y.assessment.type] ||
        x.assessment.testDate.getTime() - y.assessment.testDate.getTime() ||
        x.assessment.code.localeCompare(y.assessment.code),
    );
    const columns: GradebookColumnDto[] = columnsSource.map((c) => ({
      assessmentId: c.assessment.id.toString(),
      code: c.assessment.code,
      type: c.assessment.type,
      testDate: day(c.assessment.testDate),
      status: c.status,
      deadline: effectiveDeadline(c.assessment, gate)?.toISOString() ?? null,
      locked: isLocked(c.assessment, gate),
      fromClassName: c.fromClassName,
      cancelled: c.assessment.status === 'CANCELLED',
      cancelReason: c.assessment.cancelReason,
    }));
    const assessmentIds = columnsSource.map((c) => c.assessment.id);
    const studentIds = roster.map((r) => r.id);
    const [pending, periods] = await Promise.all([
      access.view === 'HOMEROOM'
        ? []
        : this.prisma.scoreAdjustment.findMany({
            where: { status: 'PENDING', assessmentId: { in: assessmentIds }, studentId: { in: studentIds } },
            select: { id: true, assessmentId: true, studentId: true },
          }),
      this.periodsMap([cls.id, ...roster.map((r) => r.placementClassId)]),
    ]);
    const factOf = new Map(allFacts.map((f) => [pairKey(f.assessmentId, f.studentId), f]));
    const pendingOf = new Map(pending.map((p) => [pairKey(p.assessmentId, p.studentId), p.id.toString()]));

    const rows = roster.map((st) => {
      const cells = columnsSource.map((c) => {
        const f = factOf.get(pairKey(c.assessment.id, st.id));
        return {
          value: f?.value == null ? null : String(f.value),
          verdict: f?.verdict ?? null,
          status: f?.status ?? null,
          note: f?.note ?? null,
          pendingAdjustmentId: pendingOf.get(pairKey(c.assessment.id, st.id)) ?? null,
          enteredInClassName: f && !c.fromClassName && f.classId !== cls.id ? (names.get(f.classId.toString()) ?? null) : null,
        };
      });
      // Kết quả tính từ MỌI điểm của em trong môn–học kỳ, như trang điểm của học sinh.
      const mine = facts.filter((f) => f.studentId === st.id);
      return {
        studentId: st.id.toString(),
        studentCode: st.code,
        fullName: st.fullName,
        cells,
        average: subject.gradingType === 'SCORE' ? this.averageOf(mine, st.placementClassId, subject.id, periods, formula) : null,
        verdict: subject.gradingType === 'COMMENT' ? subjectVerdict(mine, rules) : null,
        mark: st.mark,
      };
    });
    const periodsPerWeek = periods.get(pairKey(cls.id, subject.id)) ?? null;

    return {
      classId: cls.id.toString(),
      className: cls.name,
      subjectId: subject.id.toString(),
      subjectName: subject.name,
      gradingType: subject.gradingType,
      semesterId: semester.id.toString(),
      semesterName: semester.name,
      schoolYearName: semester.schoolYear.name,
      view: access.view,
      publishedOnly: access.publishedOnly,
      periodsPerWeek,
      requiredRegular: subject.gradingType === 'COMMENT' ? rules.comment.regularCount : requiredRegularCount(formula, periodsPerWeek),
      semesterLocked: !!gate?.locked,
      canRequestAdjustment: access.view === 'TEACHER' && columns.some((c) => c.locked && !c.fromClassName),
      teacherName: teaching?.teacher.fullName ?? null,
      columns,
      rows,
      formulaNote: SCORE_FORMULA_NOTE,
    };
  }

  // ───────────── Bảng tổng hợp mọi môn của một lớp ─────────────

  async classSummary(actor: AuthUser, classId: string, q: ClassSummaryQuery): Promise<ClassSummaryDto> {
    this.assertAnyScoreRole(actor);
    const cls = await this.prisma.schoolClass.findUnique({ where: { id: parseId(classId) }, include: { schoolYear: { include: { semesters: { orderBy: { number: 'asc' } } } } } });
    const reader = can(actor, 'score:read:all');
    if (!cls) {
      if (reader) throw new NotFoundException('Lớp không tồn tại');
      throw new ForbiddenException('Bạn chỉ xem được bảng điểm lớp mình chủ nhiệm');
    }
    let view: ScoreView;
    if (reader) view = 'PRINCIPAL';
    else if (can(actor, 'score:enter') && (await isHomeroomOf(this.prisma, actor, cls.id))) view = 'HOMEROOM';
    else throw new ForbiddenException('Bạn chỉ xem được bảng điểm lớp mình chủ nhiệm');

    const semesters = cls.schoolYear.semesters;
    const semester = q.semesterId ? semesters.find((s) => s.id.toString() === q.semesterId) : undefined;
    if (q.semesterId && !semester) throw new BadRequestException('Học kỳ không thuộc năm học của lớp');
    await this.limitReads(actor);

    // Học sinh của lớp lúc cuối học kỳ (cả năm: lúc cuối năm học); điểm lấy theo học sinh, không theo lớp lúc nhập.
    const roster = await this.classRoster(cls, semester ? semester.endDate : cls.schoolYear.endDate);
    const studentIds = roster.map((r) => r.id);
    const [formula, rules, assignments, facts, placements] = await Promise.all([
      this.calendar.formula(),
      this.calendar.ranking(),
      this.prisma.teachingAssignment.findMany({ where: { classId: cls.id }, include: { subject: true } }),
      // Bảng tổng hợp là kết quả chính thức: chỉ điểm đã công bố, kể cả với BGH.
      this.studentSubjectFacts({ studentIds, semesterIds: semesters.map((s) => s.id), publishedOnly: true }),
      Promise.all(semesters.map((s) => placementsAt(this.prisma, cls.schoolYearId, s.endDate, { studentIds }))),
    ]);
    const placementOf = (studentId: bigint, semesterIndex: number) =>
      placements[semesterIndex]?.get(studentId.toString())?.classId ?? cls.id;
    const periods = await this.periodsMap([cls.id, ...placements.flatMap((m) => [...m.values()].map((p) => p.classId))]);
    // Môn tính điểm trước, môn đánh giá bằng nhận xét sau (bước 34).
    const subjects = (await this.subjectsByIds(assignments.map((a) => a.subjectId), facts.map((f) => f.subjectId))).sort(
      (a, b) => Number(a.gradingType === 'COMMENT') - Number(b.gradingType === 'COMMENT') || a.name.localeCompare(b.name, 'vi'),
    );
    const entriesOf = (studentId: bigint, subjectId: bigint, index: number) => {
      const sem = semesters[index]!;
      return facts.filter((f) => f.studentId === studentId && f.subjectId === subjectId && f.semesterId === sem.id);
    };
    const bySemester = (studentId: bigint, subjectId: bigint, index: number): ScoreAverageDto | null => {
      const entries = entriesOf(studentId, subjectId, index);
      if (entries.length === 0) return null;
      return this.averageOf(entries, placementOf(studentId, index), subjectId, periods, formula);
    };
    const verdictOf = (studentId: bigint, subjectId: bigint, index: number): SubjectVerdictDto | null => {
      const entries = entriesOf(studentId, subjectId, index);
      return entries.length === 0 ? null : subjectVerdict(entries, rules);
    };
    const selected = semester ? semesters.indexOf(semester) : -1;

    const rows = roster.map((st) => ({
      studentId: st.id.toString(),
      studentCode: st.code,
      fullName: st.fullName,
      averages: subjects.map((sub) => {
        if (sub.gradingType !== 'SCORE') return null;
        if (selected >= 0) return bySemester(st.id, sub.id, selected);
        const a1 = semesters[0] ? bySemester(st.id, sub.id, 0) : null;
        const a2 = semesters[1] ? bySemester(st.id, sub.id, 1) : null;
        return a1 || a2 ? yearAverage(a1, a2, formula) : null;
      }),
      verdicts: subjects.map((sub) => {
        if (sub.gradingType !== 'COMMENT') return null;
        if (selected >= 0) return verdictOf(st.id, sub.id, selected);
        const v1 = semesters[0] ? verdictOf(st.id, sub.id, 0) : null;
        const v2 = semesters[1] ? verdictOf(st.id, sub.id, 1) : null;
        return v1 || v2 ? yearVerdict(v2) : null;
      }),
      mark: st.mark,
    }));

    return {
      classId: cls.id.toString(),
      className: cls.name,
      schoolYearName: cls.schoolYear.name,
      semesterId: semester?.id.toString() ?? null,
      periodName: semester ? semester.name : 'Cả năm',
      view,
      publishedOnly: true,
      subjects: subjects.map((s) => ({ id: s.id.toString(), code: s.code, name: s.name, gradingType: s.gradingType })),
      rows,
      formulaNote: SCORE_FORMULA_NOTE,
    };
  }

  // ───────────── Kết quả từng môn cho tổng kết (bước 34) ─────────────

  // Học sinh của lớp lúc cuối kỳ (còn học tới ngày đó) và kết quả từng môn: học kỳ = ĐTB/kết quả nhận xét của học kỳ;
  // cả năm (semesterId null) = ĐTB cả năm / kết quả học kỳ II của môn nhận xét. Chỉ điểm đã công bố (kết quả chính thức),
  // cùng hàm tính với sổ điểm và bảng tổng hợp. Môn của em: môn có phân công cho lớp của em, cộng môn em đã có điểm.
  async termFacts(
    cls: { id: bigint; schoolYearId: bigint },
    semesterId: bigint | null,
    rules: RankingRules,
    formula: ScoreFormula,
    onlyStudentIds?: bigint[],
    // Bước 36: tính như thể các đợt này đã bị huỷ (xem trước tác động trước khi huỷ đợt).
    excludeAssessmentIds: bigint[] = [],
  ): Promise<TermStudentFacts[]> {
    const year = await this.prisma.schoolYear.findUniqueOrThrow({
      where: { id: cls.schoolYearId },
      include: { semesters: { orderBy: { number: 'asc' } } },
    });
    const semesters = year.semesters;
    const selected = semesterId === null ? null : semesters.findIndex((s) => s.id === semesterId);
    if (selected === -1) throw new BadRequestException('Học kỳ không thuộc năm học của lớp');
    const at = selected === null ? year.endDate : semesters[selected]!.endDate;
    const placed = [...(await placementsAt(this.prisma, cls.schoolYearId, at, { studentIds: onlyStudentIds })).values()].filter(
      (p) => p.classId === cls.id && studyingAt(p, at),
    );
    if (placed.length === 0) return [];
    const studentIds = placed.map((p) => p.studentId);
    const indexes = selected === null ? semesters.map((_, i) => i) : [selected];
    const [users, facts, perSemester] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: studentIds } }, select: { id: true, fullName: true, studentProfile: { select: { studentCode: true } } } }),
      this.studentSubjectFacts({ studentIds, semesterIds: indexes.map((i) => semesters[i]!.id), publishedOnly: true, excludeAssessmentIds }),
      Promise.all(semesters.map((s) => placementsAt(this.prisma, cls.schoolYearId, s.endDate, { studentIds }))),
    ]);
    const semClass = (studentId: bigint, i: number) => perSemester[i]?.get(studentId.toString())?.classId ?? cls.id;
    const classIds = [cls.id, ...perSemester.flatMap((m) => [...m.values()].map((p) => p.classId))];
    const [periods, assignments] = await Promise.all([
      this.periodsMap(classIds),
      this.prisma.teachingAssignment.findMany({
        where: {
          classId: cls.id,
          OR: selected === null ? undefined : [{ semesterId: null }, { semesterId: semesters[selected]!.id }],
        },
        select: { subjectId: true },
      }),
    ]);
    const subjects = new Map((await this.subjectsByIds(assignments.map((a) => a.subjectId), facts.map((f) => f.subjectId))).map((s) => [s.id.toString(), s]));
    const assigned = new Set(assignments.map((a) => a.subjectId.toString()));
    const userOf = new Map(users.map((u) => [u.id.toString(), u]));

    return placed
      .map((p): TermStudentFacts => {
        const mine = facts.filter((f) => f.studentId === p.studentId);
        const ids = new Set([...assigned, ...mine.map((f) => f.subjectId.toString())]);
        const list = [...ids].map((id) => subjects.get(id)).filter((s): s is NonNullable<typeof s> => !!s);
        const u = userOf.get(p.studentId.toString());
        return {
          id: p.studentId,
          code: u?.studentProfile?.studentCode ?? '',
          fullName: u?.fullName ?? '',
          classId: cls.id,
          subjects: list
            .map((sub): TermSubjectFact => {
              const entriesIn = (i: number) => mine.filter((f) => f.subjectId === sub.id && f.semesterId === semesters[i]!.id);
              const all = indexes.flatMap(entriesIn);
              const exempt = all.length > 0 && all.every((f) => f.status === 'EXEMPT');
              const base = { subjectId: sub.id, code: sub.code, name: sub.name, gradingType: sub.gradingType, exempt };
              if (sub.gradingType === 'COMMENT') {
                const result =
                  selected === null
                    ? yearVerdict(semesters[1] ? subjectVerdict(entriesIn(1), rules) : null)
                    : subjectVerdict(entriesIn(selected), rules);
                return { ...base, average: null, verdict: result.value, provisional: result.provisional, missing: result.missing };
              }
              const avg = (i: number) => this.averageOf(entriesIn(i), semClass(p.studentId, i), sub.id, periods, formula);
              const result =
                selected === null ? yearAverage(semesters[0] ? avg(0) : null, semesters[1] ? avg(1) : null, formula) : avg(selected);
              return { ...base, average: result.value, verdict: null, provisional: result.provisional, missing: result.missing };
            })
            .sort((a, b) => Number(a.gradingType === 'COMMENT') - Number(b.gradingType === 'COMMENT') || a.name.localeCompare(b.name, 'vi')),
        };
      })
      .sort((a, b) => byVietnameseName(a.fullName, b.fullName));
  }

  async limitReadsFor(actor: AuthUser): Promise<void> {
    await this.limitReads(actor);
  }

  async limitExportsFor(actor: AuthUser): Promise<void> {
    await this.limitExports(actor);
  }

  // ───────────── Kết quả học tập của một học sinh ─────────────

  // Học sinh xem điểm của chính mình: chỉ điểm đã công bố, không thấy điểm bạn khác, không xếp hạng.
  // Bước 35: chọn được năm trước của chính em; em đã ra trường/chờ xếp lớp mặc định xem năm gần nhất.
  async myReport(actor: AuthUser, schoolYearId?: string): Promise<StudentReportDto> {
    if (!actor.roles.includes('STUDENT')) throw new ForbiddenException('Chỉ học sinh xem được trang điểm của em');
    await this.limitReads(actor);
    const view = await resolveViewYear(this.prisma, actor, schoolYearId);
    return { ...(await this.report(BigInt(actor.id), true, view.year ? BigInt(view.year.id) : null)), years: view.years };
  }

  // BGH: mọi điểm (cả nháp, có đánh dấu). Giáo viên chủ nhiệm của lớp hiện tại của học sinh: chỉ điểm đã công bố.
  async studentReport(actor: AuthUser, studentId: string, schoolYearId?: string): Promise<StudentReportDto> {
    this.assertAnyScoreRole(actor);
    const sid = parseId(studentId);
    const reader = can(actor, 'score:read:all');
    const year = await this.prisma.schoolYear.findFirst({ where: schoolYearId ? { id: parseId(schoolYearId) } : { isCurrent: true } });
    const enrollment = year ? await this.prisma.classEnrollment.findUnique({ where: { studentId_schoolYearId: { studentId: sid, schoolYearId: year.id } } }) : null;
    if (!reader) {
      const homeroom = !!enrollment && can(actor, 'score:enter') && (await isHomeroomOf(this.prisma, actor, enrollment.classId));
      if (!homeroom) throw new ForbiddenException('Bạn chỉ xem được điểm của học sinh lớp mình chủ nhiệm');
    } else if (!(await this.prisma.studentProfile.findUnique({ where: { userId: sid } }))) {
      throw new NotFoundException('Học sinh không tồn tại');
    }
    await this.limitReads(actor);
    return this.report(sid, !reader, year?.id ?? null);
  }

  // ───────────── Thống kê toàn trường (BGH) ─────────────

  // Mỗi học sinh tính MỘT lần mỗi môn, theo lớp của em lúc cuối học kỳ; em nghỉ học/chuyển trường trước khi hết kỳ không tính.
  async stats(actor: AuthUser, q: StatsQuery): Promise<ScoreStatsDto> {
    assertPermission(actor, 'score:read:all');
    const semester = q.semesterId
      ? await this.prisma.semester.findUnique({ where: { id: parseId(q.semesterId) }, include: { schoolYear: true } })
      : await this.currentSemester();
    if (!semester) throw new NotFoundException('Không có học kỳ để thống kê');
    await this.limitReads(actor);

    const classes = await this.prisma.schoolClass.findMany({
      where: { schoolYearId: semester.schoolYearId, grade: q.gradeLevel ? { level: q.gradeLevel } : undefined },
      include: { grade: true },
    });
    const classOf = new Map(classes.map((c) => [c.id.toString(), c]));
    const placements = [...(await placementsAt(this.prisma, semester.schoolYearId, semester.endDate)).values()].filter(
      (p) => classOf.has(p.classId.toString()) && studyingAt(p, semester.endDate),
    );
    const placementOf = new Map(placements.map((p) => [p.studentId.toString(), p.classId]));
    const [formula, periods, facts] = await Promise.all([
      this.calendar.formula(),
      this.periodsMap(classes.map((c) => c.id)),
      this.studentSubjectFacts({
        studentIds: placements.map((p) => p.studentId),
        semesterIds: [semester.id],
        subjectIds: q.subjectId ? [parseId(q.subjectId)] : undefined,
        publishedOnly: true,
      }),
    ]);
    const subjects = new Map(
      (await this.prisma.subject.findMany({ where: { id: { in: [...new Set(facts.map((f) => f.subjectId))] } } })).map((s) => [s.id.toString(), s]),
    );

    // ĐTB môn học kỳ của từng học sinh (một lần mỗi môn, theo lớp lúc cuối kỳ).
    const perStudent = new Map<string, { classId: bigint; subjectId: bigint; entries: ScoreFact[] }>();
    for (const f of facts) {
      const key = `${f.subjectId}:${f.studentId}`;
      const item = perStudent.get(key) ?? { classId: placementOf.get(f.studentId.toString())!, subjectId: f.subjectId, entries: [] };
      item.entries.push(f);
      perStudent.set(key, item);
    }
    const groups = new Map<string, { base: Omit<ScoreStatGroupDto, 'averaged' | 'provisional' | 'mean' | 'below5' | 'buckets'>; values: ScoreAverageDto[] }>();
    const add = (base: Omit<ScoreStatGroupDto, 'averaged' | 'provisional' | 'mean' | 'below5' | 'buckets'>, avg: ScoreAverageDto) => {
      const g = groups.get(base.key) ?? { base, values: [] };
      g.values.push(avg);
      groups.set(base.key, g);
    };
    for (const item of perStudent.values()) {
      const avg = this.averageOf(item.entries, item.classId, item.subjectId, periods, formula);
      if (avg.value === null) continue;
      const cls = classOf.get(item.classId.toString());
      const sub = subjects.get(item.subjectId.toString());
      if (!cls || !sub) continue;
      const level = cls.grade.level;
      add({ key: `cs:${cls.id}:${sub.id}`, label: `${cls.name} – ${sub.name}`, gradeLevel: level, classId: cls.id.toString(), subjectId: sub.id.toString() }, avg);
      add({ key: `s:${level}:${sub.id}`, label: `${sub.name} – khối ${level}`, gradeLevel: level, classId: null, subjectId: sub.id.toString() }, avg);
      add({ key: `c:${cls.id}`, label: cls.name, gradeLevel: level, classId: cls.id.toString(), subjectId: null }, avg);
      add({ key: `g:${level}`, label: `Khối ${level}`, gradeLevel: level, classId: null, subjectId: null }, avg);
    }
    const summarize = (prefix: string) =>
      [...groups.values()]
        .filter((g) => g.base.key.startsWith(prefix))
        .map(({ base, values }) => {
          const buckets = SCORE_BUCKETS.map(() => 0);
          for (const v of values) buckets[bucketOf(v.value!)]!++;
          const sum = values.reduce((s, v) => s + v.value!, 0);
          return {
            ...base,
            averaged: values.length,
            provisional: values.filter((v) => v.provisional).length,
            mean: values.length ? Math.round((sum / values.length) * 100) / 100 : null,
            below5: values.filter((v) => v.value! < 5).length,
            buckets,
          };
        })
        .sort((a, b) => (a.gradeLevel ?? 0) - (b.gradeLevel ?? 0) || a.label.localeCompare(b.label, 'vi'));

    return {
      semesterId: semester.id.toString(),
      semesterName: semester.name,
      schoolYearName: semester.schoolYear.name,
      byClassSubject: summarize('cs:'),
      bySubject: summarize('s:'),
      byClass: summarize('c:'),
      byGrade: summarize('g:'),
      note: SCORE_STATS_NOTE,
    };
  }

  // ───────────── Xuất Excel (ghi audit, không ghi giá trị điểm) ─────────────

  async exportGradebook(actor: AuthUser, q: GradebookQuery, ip?: string): Promise<{ file: Buffer; filename: string }> {
    await this.limitExports(actor);
    const g = await this.gradebook(actor, q);
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Sổ điểm');
    sheet.addRow([safeCell(`Sổ điểm ${g.subjectName} – lớp ${g.className} – ${g.semesterName} – ${g.schoolYearName}`)]);
    if (g.publishedOnly) sheet.addRow(['Chỉ gồm điểm đã công bố']);
    const comment = g.gradingType === 'COMMENT';
    sheet.addRow([
      'STT',
      'Mã HS',
      'Họ và tên',
      ...g.columns.map((c) => safeCell(`${c.code}${c.status === 'DRAFT' ? ' (nháp)' : ''}`)),
      comment ? 'Kết quả học kỳ' : 'ĐTB môn',
      'Ghi chú',
    ]);
    g.rows.forEach((r, i) => {
      const result = comment ? r.verdict : r.average;
      const cell = (c: (typeof r.cells)[number]) => {
        if (c.status !== 'GRADED') return c.status ? SCORE_STATUS_NAMES[c.status] : '';
        return c.verdict ? SCORE_VERDICT_SHORT[c.verdict] : Number(c.value);
      };
      sheet.addRow([
        i + 1,
        safeCell(r.studentCode),
        safeCell(r.fullName),
        ...r.cells.map(cell),
        comment ? (r.verdict?.value ? SCORE_VERDICT_SHORT[r.verdict.value] : '') : (r.average?.value ?? ''),
        safeCell(result?.provisional ? `${comment ? 'Chưa đủ' : 'Tạm tính'}: ${result.missing.join('; ')}` : ''),
      ]);
    });
    sheet.addRow([]);
    sheet.addRow([safeCell(g.formulaNote)]);
    await this.recordExport(actor, 'gradebook', ip, { class: g.className, subject: g.subjectName, semester: g.semesterName, rows: g.rows.length });
    return { file: Buffer.from(await wb.xlsx.writeBuffer()), filename: `so-diem-${g.classId}-${g.subjectId}-${g.semesterId}.xlsx` };
  }

  async exportClassSummary(actor: AuthUser, classId: string, q: ClassSummaryQuery, ip?: string): Promise<{ file: Buffer; filename: string }> {
    await this.limitExports(actor);
    const s = await this.classSummary(actor, classId, q);
    const wb = new ExcelJS.Workbook();
    const sheet = wb.addWorksheet('Bảng điểm lớp');
    sheet.addRow([safeCell(`Bảng điểm trung bình lớp ${s.className} – ${s.periodName} – ${s.schoolYearName} (điểm đã công bố)`)]);
    sheet.addRow(['STT', 'Mã HS', 'Họ và tên', ...s.subjects.map((sub) => safeCell(sub.name))]);
    s.rows.forEach((r, i) =>
      sheet.addRow([
        i + 1,
        safeCell(r.studentCode),
        safeCell(r.fullName),
        ...r.averages.map((a, j) => {
          const v = r.verdicts[j];
          if (v) return v.value ? SCORE_VERDICT_SHORT[v.value] : v.provisional ? 'Chưa đủ' : '';
          return a?.value == null ? '' : a.provisional ? `${formatScore(a.value)} (tạm tính)` : a.value;
        }),
      ]),
    );
    sheet.addRow([]);
    sheet.addRow([safeCell(s.formulaNote)]);
    await this.recordExport(actor, 'class_summary', ip, { class: s.className, period: s.periodName, rows: s.rows.length });
    return { file: Buffer.from(await wb.xlsx.writeBuffer()), filename: `bang-diem-lop-${s.classId}${s.semesterId ? `-${s.semesterId}` : '-ca-nam'}.xlsx` };
  }

  // ───────────── Nội bộ ─────────────

  // Bước 37: lần sửa gần nhất (score_history) của từng điểm SAU lúc lớp–đợt được công bố. Chỉ thời điểm, không giá trị.
  private async editedAfterPublish(studentId: bigint, facts: ScoreFact[]): Promise<Map<string, string>> {
    const published = facts.filter((f) => f.published);
    const out = new Map<string, string>();
    if (published.length === 0) return out;
    const ids = [...new Set(published.map((f) => f.assessmentId))];
    const [history, classes] = await Promise.all([
      this.prisma.scoreHistory.groupBy({ by: ['assessmentId'], where: { studentId, assessmentId: { in: ids } }, _max: { changedAt: true } }),
      this.prisma.assessmentClass.findMany({
        where: { assessmentId: { in: ids }, classId: { in: [...new Set(published.map((f) => f.classId))] } },
        select: { assessmentId: true, classId: true, publishedAt: true },
      }),
    ]);
    for (const f of published) {
      const last = history.find((h) => h.assessmentId === f.assessmentId)?._max.changedAt;
      const at = classes.find((c) => c.assessmentId === f.assessmentId && c.classId === f.classId)?.publishedAt;
      if (last && at && last.getTime() > at.getTime()) out.set(f.assessmentId.toString(), last.toISOString());
    }
    return out;
  }

  private async report(studentId: bigint, publishedOnly: boolean, schoolYearId: bigint | null): Promise<StudentReportDto> {
    const user = await this.prisma.user.findUnique({ where: { id: studentId }, include: { studentProfile: true } });
    const year = schoolYearId
      ? await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId }, include: { semesters: { orderBy: { number: 'asc' } } } })
      : null;
    const base = {
      studentId: studentId.toString(),
      studentCode: user?.studentProfile?.studentCode ?? '',
      fullName: user?.fullName ?? '',
      publishedOnly,
      formulaNote: SCORE_FORMULA_NOTE,
      years: [],
    };
    if (!year) return { ...base, className: null, schoolYearId: null, schoolYearName: null, semesters: [], year: [] };

    const enrollment = await this.prisma.classEnrollment.findUnique({
      where: { studentId_schoolYearId: { studentId, schoolYearId: year.id } },
      include: { class: true },
    });
    const classId = enrollment?.classId ?? null;
    // Lớp của em lúc cuối mỗi học kỳ: số tiết/tuần dùng khi tính ĐTB (giống sổ điểm và thống kê).
    const placements = await Promise.all(year.semesters.map((s) => placementsAt(this.prisma, year.id, s.endDate, { studentIds: [studentId] })));
    const semesterClass = year.semesters.map((_, i) => placements[i]!.get(studentId.toString())?.classId ?? classId);
    const [formula, rules, periods, facts, assigned] = await Promise.all([
      this.calendar.formula(),
      this.calendar.ranking(),
      this.periodsMap(semesterClass.filter((c): c is bigint => c !== null)),
      this.studentSubjectFacts({ studentIds: [studentId], semesterIds: year.semesters.map((s) => s.id), publishedOnly }),
      classId ? this.prisma.teachingAssignment.findMany({ where: { classId }, select: { subjectId: true } }) : [],
    ]);
    const subjectIds = [...new Set([...assigned.map((a) => a.subjectId), ...facts.map((f) => f.subjectId)].map(String))].map((s) => BigInt(s));
    const edited = await this.editedAfterPublish(studentId, facts);
    const subjects = (await this.prisma.subject.findMany({ where: { id: { in: subjectIds } } })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));

    const semesterAverages = new Map<string, ScoreAverageDto>();
    const semesterVerdicts = new Map<string, SubjectVerdictDto>();
    const semesters = year.semesters.map((sem, index) => ({
      semesterId: sem.id.toString(),
      semesterName: sem.name,
      subjects: subjects.map((sub): StudentSubjectReportDto => {
        const entries = facts
          .filter((f) => f.semesterId === sem.id && f.subjectId === sub.id)
          .sort((x, y) => TYPE_ORDER[x.type] - TYPE_ORDER[y.type] || x.testDate.getTime() - y.testDate.getTime());
        const placed = semesterClass[index];
        const average =
          sub.gradingType === 'SCORE' && entries.length > 0
            ? placed
              ? this.averageOf(entries, placed, sub.id, periods, formula)
              : subjectAverage(entries, null, formula)
            : null;
        if (average) semesterAverages.set(pairKey(sem.id, sub.id), average);
        const verdict = sub.gradingType === 'COMMENT' && entries.length > 0 ? subjectVerdict(entries, rules) : null;
        if (verdict) semesterVerdicts.set(pairKey(sem.id, sub.id), verdict);
        return {
          subjectId: sub.id.toString(),
          subjectCode: sub.code,
          subjectName: sub.name,
          gradingType: sub.gradingType,
          entries: entries.map((f) => ({
            assessmentId: f.assessmentId.toString(),
            code: f.code,
            type: f.type,
            testDate: day(f.testDate),
            value: f.value === null ? null : String(f.value),
            verdict: f.verdict,
            status: f.status,
            note: f.note,
            published: f.published,
            editedAt: edited.get(f.assessmentId.toString()) ?? null,
          })),
          average,
          verdict,
        };
      }),
    }));
    const [hk1, hk2] = year.semesters;
    const yearRows = subjects
      .map((sub) => {
        const base = { subjectId: sub.id.toString(), subjectName: sub.name, gradingType: sub.gradingType };
        if (sub.gradingType === 'COMMENT') {
          const v1 = hk1 ? (semesterVerdicts.get(pairKey(hk1.id, sub.id)) ?? null) : null;
          const v2 = hk2 ? (semesterVerdicts.get(pairKey(hk2.id, sub.id)) ?? null) : null;
          return { ...base, average: null, verdict: yearVerdict(v2), has: !!(v1 || v2) };
        }
        const a1 = hk1 ? (semesterAverages.get(pairKey(hk1.id, sub.id)) ?? null) : null;
        const a2 = hk2 ? (semesterAverages.get(pairKey(hk2.id, sub.id)) ?? null) : null;
        return { ...base, average: yearAverage(a1, a2, formula), verdict: null, has: !!(a1 || a2) };
      })
      .filter((r) => r.has)
      .map(({ has: _has, ...r }) => r);

    return { ...base, className: enrollment?.class.name ?? null, schoolYearId: year.id.toString(), schoolYearName: year.name, semesters, year: yearRows };
  }

  // Ai được xem sổ điểm lớp–môn–học kỳ và xem ở chế độ nào.
  private async gradebookAccess(
    actor: AuthUser,
    classId: bigint,
    subjectId: bigint,
    semester: { id: bigint; schoolYearId: bigint },
  ): Promise<Access> {
    if (can(actor, 'score:enter')) {
      const scopes = await this.scores.teacherScopes(actor, semester.schoolYearId);
      const covered = assignmentCovers(scopes, {
        teacherId: actor.id,
        classId: classId.toString(),
        subjectId: subjectId.toString(),
        schoolYearId: semester.schoolYearId.toString(),
        semesterId: semester.id.toString(),
      });
      if (covered) return { view: 'TEACHER', publishedOnly: false };
    }
    if (can(actor, 'score:read:all')) return { view: 'PRINCIPAL', publishedOnly: false };
    if (can(actor, 'score:enter') && (await isHomeroomOf(this.prisma, actor, classId))) return { view: 'HOMEROOM', publishedOnly: true };
    throw new ForbiddenException(OUT_OF_SCOPE);
  }

  // Học sinh của một lớp tại một ngày (bước 33): em xếp ở lớp này lúc đó (theo class_enrollments + class_transfers),
  // cộng học sinh đã rời lớp còn điểm nhập ở lớp này (extraIds). mark khác null khi em không còn học ở lớp này.
  // Em có mark xếp sau, cùng thứ tự tên.
  private async classRoster(cls: { id: bigint; schoolYearId: bigint }, at: Date, extraIds: bigint[] = []): Promise<RosterRow[]> {
    const placements = await placementsAt(this.prisma, cls.schoolYearId, at);
    // Năm đã kết thúc (bước 35): em học trọn năm rồi mới rời trường (ra trường, nghỉ hè) không bị gắn nhãn.
    const closedEnd = (await closedYearName(this.prisma, cls.schoolYearId))
      ? ((await this.prisma.schoolYear.findUnique({ where: { id: cls.schoolYearId }, select: { endDate: true } }))?.endDate ?? null)
      : null;
    const inClass = [...placements.values()].filter((p) => p.classId === cls.id).map((p) => p.studentId);
    const inClassSet = new Set(inClass.map(String));
    const ids = [...inClass, ...[...new Set(extraIds.map(String))].filter((id) => !inClassSet.has(id)).map((id) => BigInt(id))];
    if (ids.length === 0) return [];
    const [users, names] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, fullName: true, studentProfile: { select: { studentCode: true } } } }),
      this.classNames([...placements.values()].filter((p) => ids.includes(p.studentId)).map((p) => p.currentClassId)),
    ]);
    const rows = users.map((u): RosterRow => {
      const p = placements.get(u.id.toString());
      const leftStatus = p && p.status !== 'STUDYING' && !(closedEnd && enrolledThroughYear(p, closedEnd)) ? p.status : null;
      const movedToClassName = p && p.currentClassId !== cls.id ? (names.get(p.currentClassId.toString()) ?? null) : null;
      return {
        id: u.id,
        code: u.studentProfile?.studentCode ?? '',
        fullName: u.fullName,
        inClass: inClassSet.has(u.id.toString()),
        placementClassId: p?.classId ?? cls.id,
        mark: leftStatus || movedToClassName ? { leftStatus, leftAt: leftStatus && p?.leftAt ? day(p.leftAt) : null, movedToClassName } : null,
      };
    });
    return rows.sort((a, b) => Number(!!a.mark) - Number(!!b.mark) || byVietnameseName(a.fullName, b.fullName));
  }

  private async classNames(ids: bigint[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids.map(String))].map((id) => BigInt(id));
    if (unique.length === 0) return new Map();
    const rows = await this.prisma.schoolClass.findMany({ where: { id: { in: unique } }, select: { id: true, name: true } });
    return new Map(rows.map((r) => [r.id.toString(), r.name]));
  }

  // ĐTB môn học kỳ của MỘT học sinh – dùng chung cho sổ điểm, bảng tổng hợp, trang điểm của học sinh, thống kê, nên cùng
  // tập điểm thì luôn ra cùng kết quả. Số tiết/tuần theo lớp của em lúc cuối học kỳ.
  private averageOf(entries: ScoreAverageEntry[], classId: bigint, subjectId: bigint, periods: Map<string, number>, formula: ScoreFormula): ScoreAverageDto {
    return subjectAverage(entries, periods.get(pairKey(classId, subjectId)) ?? null, formula);
  }

  // Điểm THEO HỌC SINH (bước 33): mọi điểm đã lưu của các em trong các học kỳ, bất kể lớp lúc nhập (scores.class_id);
  // published = lớp lúc nhập của điểm đã được công bố trong đợt đó.
  // Nguồn điểm DÙNG CHUNG cho ĐTB, xếp loại, tổng kết, thống kê, trang điểm học sinh. Bước 36: đợt đã huỷ bị loại ở đây
  // (một chỗ, không rải điều kiện); chỉ sổ điểm xin cả đợt đã huỷ (`includeCancelled`) để hiện gạch ngang.
  private async studentSubjectFacts(filter: {
    studentIds: bigint[];
    semesterIds: bigint[];
    subjectIds?: bigint[];
    publishedOnly: boolean;
    includeCancelled?: boolean;
    excludeAssessmentIds?: bigint[];
  }): Promise<ScoreFact[]> {
    if (filter.studentIds.length === 0) return [];
    const scores = await this.prisma.score.findMany({
      where: {
        studentId: { in: filter.studentIds },
        assessmentId: filter.excludeAssessmentIds?.length ? { notIn: filter.excludeAssessmentIds } : undefined,
        assessment: {
          semesterId: { in: filter.semesterIds },
          subjectId: filter.subjectIds ? { in: filter.subjectIds } : undefined,
          status: filter.includeCancelled ? undefined : 'ACTIVE',
        },
      },
      include: { assessment: { select: { code: true, type: true, testDate: true, subjectId: true, semesterId: true, status: true } } },
    });
    if (scores.length === 0) return [];
    const published = new Set(
      (
        await this.prisma.assessmentClass.findMany({
          where: { status: 'PUBLISHED', assessmentId: { in: [...new Set(scores.map((s) => s.assessmentId))] } },
          select: { assessmentId: true, classId: true },
        })
      ).map((ac) => pairKey(ac.assessmentId, ac.classId)),
    );
    return scores
      .map((s) => ({
        assessmentId: s.assessmentId,
        code: s.assessment.code,
        type: s.assessment.type,
        testDate: s.assessment.testDate,
        subjectId: s.assessment.subjectId,
        semesterId: s.assessment.semesterId,
        studentId: s.studentId,
        classId: s.classId,
        value: num(s.value),
        verdict: s.verdict,
        status: s.status,
        note: s.note,
        published: published.has(pairKey(s.assessmentId, s.classId)),
        cancelled: s.assessment.status === 'CANCELLED',
      }))
      .filter((f) => !filter.publishedOnly || f.published);
  }

  // Số tiết/tuần của lớp–môn: ghi đè theo lớp, không có thì định mức theo khối, không có nữa thì số tiết phân công.
  private async periodsMap(classIds: bigint[]): Promise<Map<string, number>> {
    if (classIds.length === 0) return new Map();
    const classes = await this.prisma.schoolClass.findMany({ where: { id: { in: classIds } }, select: { id: true, gradeId: true, schoolYearId: true } });
    const [overrides, quotas, assignments] = await Promise.all([
      this.prisma.classPeriodQuota.findMany({ where: { classId: { in: classIds } } }),
      this.prisma.subjectPeriodQuota.findMany({
        where: { schoolYearId: { in: [...new Set(classes.map((c) => c.schoolYearId))] }, gradeId: { in: [...new Set(classes.map((c) => c.gradeId))] } },
      }),
      this.prisma.teachingAssignment.findMany({ where: { classId: { in: classIds } }, select: { classId: true, subjectId: true, periodsPerWeek: true } }),
    ]);
    const result = new Map<string, number>();
    for (const a of assignments) result.set(pairKey(a.classId, a.subjectId), Math.max(result.get(pairKey(a.classId, a.subjectId)) ?? 0, a.periodsPerWeek));
    for (const c of classes) {
      for (const q of quotas) {
        if (q.gradeId === c.gradeId && q.schoolYearId === c.schoolYearId) result.set(pairKey(c.id, q.subjectId), q.periodsPerWeek);
      }
    }
    for (const o of overrides) result.set(pairKey(o.classId, o.subjectId), o.periodsPerWeek);
    return result;
  }

  private async subjectsByIds(...idLists: bigint[][]) {
    const ids = [...new Set(idLists.flat().map(String))].map((s) => BigInt(s));
    return (await this.prisma.subject.findMany({ where: { id: { in: ids } } })).sort((a, b) => a.name.localeCompare(b.name, 'vi'));
  }

  private async currentSemester() {
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    if (!year) return null;
    const today = vnToday();
    const s =
      year.semesters.find((x) => day(x.startDate) <= today && today <= day(x.endDate)) ??
      year.semesters.filter((x) => day(x.startDate) <= today).at(-1) ??
      year.semesters[0];
    return s ? { ...s, schoolYear: year } : null;
  }

  private assertAnyScoreRole(actor: AuthUser): void {
    if (!can(actor, 'score:enter') && !can(actor, 'score:read:all')) assertPermission(actor, 'score:read:all');
  }

  private async limitReads(actor: AuthUser): Promise<void> {
    const { count, retryAfterSec } = await this.limits.increment('score-read', actor.id, 60);
    if (count > SCORE_READS_PER_MIN) {
      throw new HttpException(`Bạn xem bảng điểm quá nhiều lần, vui lòng thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private async limitExports(actor: AuthUser): Promise<void> {
    const { count, retryAfterSec } = await this.limits.increment('score-export', actor.id, 60);
    if (count > SCORE_EXPORTS_PER_MIN) {
      throw new HttpException(`Bạn xuất file quá nhiều lần, vui lòng thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  private recordExport(actor: AuthUser, kind: string, ip: string | undefined, params: Record<string, unknown>) {
    return this.audit.record({ userId: actor.id, channel: 'web', action: 'score.export', targetType: 'score', params: { kind, ...params }, ok: true, ip });
  }
}
