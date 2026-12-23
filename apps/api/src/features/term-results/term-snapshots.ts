import {
  classifyLearning,
  PENDING_OUTCOMES,
  relearning,
  retestEligible,
  summerOutcome,
  yearOutcome,
  type ScoreVerdict,
  type SubjectResultInput,
  type TermStudentResultDto,
  type TermSubjectResultDto,
} from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { CLASS_NAME_SELECT, className } from '../academic/class-name.js';
import { rulesOfPolicies, type GradingRules } from '../scores/grading-policy.js';

// Kết quả tổng kết của một học sinh trong một kỳ (vừa tính lại, hoặc đọc từ bản đã chốt).
export type TermRow = Omit<TermStudentResultDto, 'subjects' | 'mark'> & { classId: string; subjects: TermSubjectResultDto[] };

export interface RetestEntry {
  subjectId: string;
  value: number | null;
  verdict: ScoreVerdict | null;
}

// Bản đã chốt: phiên bản mới nhất của term_results cùng quy tắc đã dùng.
export interface TermSnapshot {
  id: bigint;
  studentId: bigint;
  classId: bigint;
  schoolYearId: bigint;
  semesterId: bigint | null; // null: cả năm
  version: number;
  publishedAt: Date | null;
  gradeLevel: number;
  rules: GradingRules;
  row: TermRow;
}

const FINAL_GRADE = 12;
const EXEMPT_REASON = 'Miễn';
const REASON_MAX = 200;
const JOIN = '; ';

const INCLUDE = {
  student: { select: { fullName: true, studentProfile: { select: { studentCode: true } } } },
  class: { select: { ...CLASS_NAME_SELECT } },
  schoolYear: { select: { semesters: { select: { id: true, number: true }, orderBy: { number: 'asc' } } } },
  versions: {
    orderBy: { version: 'desc' },
    take: 1,
    include: { subjects: { include: { subject: { select: { code: true, name: true, gradingType: true } } } } },
  },
} satisfies Prisma.TermResultInclude;
type Loaded = Prisma.TermResultGetPayload<{ include: typeof INCLUDE }>;

// Đọc các bản đã chốt. Chỉ con số lúc chốt nằm trong phiên bản; tên, mã, lớp, nhận xét rèn luyện đọc từ bảng gốc, còn lý do và
// kết quả trước hè tính lại bằng hàm thuần theo đúng quy chế đã dùng.
export async function loadTermSnapshots(
  prisma: PrismaService | Prisma.TransactionClient,
  where: Prisma.TermResultWhereInput,
  orderBy?: Prisma.TermResultOrderByWithRelationInput,
): Promise<TermSnapshot[]> {
  const rows = (await prisma.termResult.findMany({ where, orderBy, include: INCLUDE })).filter((r) => r.versions.length > 0);
  if (rows.length === 0) return [];
  const semesterIds = [...new Set(rows.flatMap((r) => r.schoolYear.semesters.map((s) => s.id)))];
  const [rules, ratings] = await Promise.all([
    rulesOfPolicies(prisma, rows.map((r) => r.policyId)),
    prisma.conductRating.findMany({
      where: { studentId: { in: [...new Set(rows.map((r) => r.studentId))] }, semesterId: { in: semesterIds } },
      select: { studentId: true, semesterId: true, comment: true, absencesExcused: true, absencesUnexcused: true },
    }),
  ]);
  const ratingOf = new Map(ratings.map((r) => [`${r.studentId}:${r.semesterId}`, r]));
  return rows.map((r) => {
    const semesters = r.schoolYear.semesters.filter((s) => r.term === null || s.number === r.term);
    const mine = semesters.map((s) => ratingOf.get(`${r.studentId}:${s.id}`) ?? null);
    const used = rules.get(r.policyId.toString())!;
    return {
      id: r.id,
      studentId: r.studentId,
      classId: r.classId,
      schoolYearId: r.schoolYearId,
      semesterId: r.term === null ? null : (semesters[0]?.id ?? null),
      version: r.versions[0]!.version,
      publishedAt: r.publishedAt,
      gradeLevel: r.class.grade.level,
      rules: used,
      row: rowOf(r, mine, used),
    };
  });
}

function rowOf(r: Loaded, ratings: ({ comment: string | null; absencesExcused: number; absencesUnexcused: number } | null)[], rules: GradingRules): TermRow {
  const v = r.versions[0]!;
  const year = r.term === null;
  const subjects = v.subjects
    .map((s): TermSubjectResultDto => {
      const { gradingType } = s.subject;
      const exempt = s.missingReason === EXEMPT_REASON;
      const facts = { gradingType, average: s.average === null ? null : Number(s.average), verdict: s.verdict, exempt };
      const missing = exempt || !s.missingReason ? [] : s.missingReason.split(JOIN);
      return {
        subjectId: s.subjectId.toString(),
        subjectCode: s.subject.code,
        subjectName: s.subject.name,
        ...facts,
        provisional: missing.length > 0,
        missing,
        retestEligible: year && retestEligible(facts, rules.ranking),
        retest: s.retestValue === null ? null : retestOf(gradingType, Number(s.retestValue)),
      };
    })
    .sort((a, b) => Number(a.gradingType === 'COMMENT') - Number(b.gradingType === 'COMMENT') || a.subjectName.localeCompare(b.subjectName, 'vi'));
  const rated = ratings.length > 0 && ratings.every((x) => x !== null) ? ratings.map((x) => x!) : null;
  // Phiên bản giữ tổng số buổi; phần có phép/không phép lấy từ đánh giá rèn luyện khi còn khớp tổng.
  const split = rated && { excused: rated.reduce((n, x) => n + x.absencesExcused, 0), unexcused: rated.reduce((n, x) => n + x.absencesUnexcused, 0) };
  const absences = v.absences === null ? null : split && split.excused + split.unexcused === v.absences ? split : { excused: v.absences, unexcused: 0 };
  const finalGrade = r.class.grade.level === FINAL_GRADE;
  const initial = year ? yearOutcome({ learning: v.learning, conduct: v.conduct, absences: v.absences, finalGrade }, rules.ranking) : null;
  const base: TermRow = {
    studentId: r.studentId.toString(),
    studentCode: r.student.studentProfile?.studentCode ?? '',
    fullName: r.student.fullName,
    classId: r.classId.toString(),
    className: className(r.class),
    subjects,
    learning: v.learning,
    learningReasons: classifyLearning(subjects.map(toSubjectInput), rules.ranking).reasons,
    conduct: v.conduct,
    conductComment: year ? null : (ratings[0]?.comment ?? null),
    absences,
    outcome: initial?.outcome ?? null,
    initialOutcome: initial?.outcome ?? null,
    outcomeReasons: initial?.reasons ?? [],
    title: v.title,
    relearning: null,
    summer: null,
    retestDone: false,
    finalizedAt: r.finalizedAt.toISOString(),
    publishedAt: r.publishedAt?.toISOString() ?? null,
  };
  if (!year) return base;
  return { ...applySummer(base, retestEntries(base), v.summerResult, rules, finalGrade), outcome: v.outcome };
}

// Kết quả kiểm tra lại đã nhập (null: chưa nhập môn nào).
export function retestEntries(row: Pick<TermRow, 'subjects'>): RetestEntry[] | null {
  const done = row.subjects.filter((s) => s.retest).map((s) => ({ subjectId: s.subjectId, value: s.retest!.value, verdict: s.retest!.verdict }));
  return done.length > 0 ? done : null;
}

// Áp kết quả sau hè lên kết quả cả năm: điểm kiểm tra lại thay kết quả cả năm của môn đó khi xếp loại lại.
export function applySummer(row: TermRow, retest: RetestEntry[] | null, summer: ScoreVerdict | null, rules: GradingRules, finalGrade: boolean): TermRow {
  const initial = row.initialOutcome;
  const byId = new Map((retest ?? []).map((r) => [r.subjectId, r]));
  const subjects = row.subjects.map((s) => {
    const r = byId.get(s.subjectId);
    return { ...s, retest: r ? { value: r.value, verdict: r.verdict } : null };
  });
  const relearn = retest ? relearning(subjects.map((s) => ({ ...toSubjectInput(s), subjectId: s.subjectId })), retest, rules.ranking) : null;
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

// Nội dung một phiên bản (term_result_versions + term_result_subjects); cũng là thứ so sánh để biết kết quả có đổi không.
export function versionData(r: TermRow) {
  return {
    learning: r.learning,
    conduct: r.conduct,
    absences: r.absences ? r.absences.excused + r.absences.unexcused : null,
    outcome: r.outcome,
    title: r.title,
    summerResult: r.summer,
    subjects: r.subjects
      .map((s) => ({
        subjectId: s.subjectId,
        average: s.average,
        verdict: s.verdict,
        retestValue: s.retest ? retestNumber(s.retest) : null,
        missingReason: s.exempt ? EXEMPT_REASON : joinReasons(s.missing),
      }))
      .sort((a, b) => a.subjectId.localeCompare(b.subjectId)),
  };
}

// Prisma: ghi một phiên bản kèm kết quả từng môn.
export function versionCreate(r: TermRow) {
  const { subjects, ...data } = versionData(r);
  return { ...data, subjects: { create: subjects.map((s) => ({ ...s, subjectId: BigInt(s.subjectId) })) } };
}

export function toSubjectInput(s: TermSubjectResultDto): SubjectResultInput {
  return { name: s.subjectName, gradingType: s.gradingType, average: s.average, verdict: s.verdict, provisional: s.provisional, missing: s.missing, exempt: s.exempt };
}

// Môn đánh giá bằng nhận xét ghi kết quả kiểm tra lại vào cùng cột số: 1 = Đạt, 0 = Chưa đạt (loại môn cho biết cách đọc).
const retestNumber = (r: { value: number | null; verdict: ScoreVerdict | null }): number | null => (r.verdict ? (r.verdict === 'PASS' ? 1 : 0) : r.value);
const retestOf = (gradingType: TermSubjectResultDto['gradingType'], n: number): NonNullable<TermSubjectResultDto['retest']> =>
  gradingType === 'COMMENT' ? { value: null, verdict: n >= 1 ? 'PASS' : 'FAIL' } : { value: n, verdict: null };

// Ghép lý do thiếu dữ liệu cho vừa cột; quá dài thì bỏ hẳn lý do cuối, không cắt giữa câu.
function joinReasons(missing: string[]): string | null {
  let out = '';
  for (const m of missing) {
    const next = out ? out + JOIN + m : m;
    if (next.length > REASON_MAX) break;
    out = next;
  }
  return out || (missing[0]?.slice(0, REASON_MAX) ?? null);
}
