import type { HomeroomProblem } from './academic.js';
import type { ViewableYearDto } from './rollover.js';
// Đánh giá, xếp loại và tổng kết theo Thông tư 22/2021/TT-BGDĐT (bước 34). Mọi kết quả là HÀM THUẦN tính lại từ điểm,
// đánh giá rèn luyện và quy tắc (khoá `scores.ranking`); chỉ lưu bản chụp khi Ban giám hiệu chốt tổng kết (term_results).
// Ngưỡng dưới đây là MẶC ĐỊNH, nhà trường cần đối chiếu văn bản hiện hành (RANKING_NOTE luôn hiện ở giao diện).
import type { GradingType } from './academic.js';
import type { AssessmentType, RosterMarkDto, ScoreAverageEntry, ScoreStatus, ScoreVerdict, ScoreView } from './scores.js';

// ───────────────────────────── Mức đánh giá ─────────────────────────────

// Dùng chung cho kết quả học tập và kết quả rèn luyện.
export const RESULT_LEVELS = ['TOT', 'KHA', 'DAT', 'CHUA_DAT'] as const;
export type ResultLevel = (typeof RESULT_LEVELS)[number];
export const RESULT_LEVEL_NAMES: Record<ResultLevel, string> = { TOT: 'Tốt', KHA: 'Khá', DAT: 'Đạt', CHUA_DAT: 'Chưa đạt' };
const LEVEL_RANK: Record<ResultLevel, number> = { TOT: 3, KHA: 2, DAT: 1, CHUA_DAT: 0 };
export const levelAtLeast = (level: ResultLevel, min: ResultLevel): boolean => LEVEL_RANK[level] >= LEVEL_RANK[min];

// Kết quả cuối năm. HOAN_THANH: lớp 12 được công nhận hoàn thành chương trình (thay cho "lên lớp").
export const YEAR_OUTCOMES = ['LEN_LOP', 'HOAN_THANH', 'KIEM_TRA_LAI', 'REN_LUYEN_HE', 'KIEM_TRA_LAI_REN_LUYEN_HE', 'O_LAI_LOP'] as const;
export type YearOutcome = (typeof YEAR_OUTCOMES)[number];
export const YEAR_OUTCOME_NAMES: Record<YearOutcome, string> = {
  LEN_LOP: 'Lên lớp',
  HOAN_THANH: 'Hoàn thành chương trình',
  KIEM_TRA_LAI: 'Kiểm tra lại',
  REN_LUYEN_HE: 'Rèn luyện trong hè',
  KIEM_TRA_LAI_REN_LUYEN_HE: 'Kiểm tra lại và rèn luyện trong hè',
  O_LAI_LOP: 'Ở lại lớp',
};
// Đang chờ kết quả sau hè (kiểm tra lại / rèn luyện hè).
export const PENDING_OUTCOMES: readonly YearOutcome[] = ['KIEM_TRA_LAI', 'REN_LUYEN_HE', 'KIEM_TRA_LAI_REN_LUYEN_HE'];
export const needsRetest = (o: YearOutcome | null) => o === 'KIEM_TRA_LAI' || o === 'KIEM_TRA_LAI_REN_LUYEN_HE';
export const needsSummer = (o: YearOutcome | null) => o === 'REN_LUYEN_HE' || o === 'KIEM_TRA_LAI_REN_LUYEN_HE';

export const STUDENT_TITLES = ['XUAT_SAC', 'GIOI'] as const;
export type StudentTitle = (typeof STUDENT_TITLES)[number];
export const STUDENT_TITLE_NAMES: Record<StudentTitle, string> = { XUAT_SAC: 'Học sinh Xuất sắc', GIOI: 'Học sinh Giỏi' };

// ───────────────────────────── Quy tắc (cấu hình được) ─────────────────────────────

// Một mức học tập đạt khi: số môn nhận xét Chưa đạt ≤ maxCommentFail, mọi môn tính điểm có ĐTB ≥ minEvery,
// và có ít nhất atLeastCount môn tính điểm có ĐTB ≥ atLeastMin.
export interface LearningLevelRule {
  maxCommentFail: number;
  minEvery: number;
  atLeastCount: number;
  atLeastMin: number;
}

export interface RankingRules {
  // Môn đánh giá bằng nhận xét (Điều 7, Điều 9): số lần đánh giá thường xuyên mỗi học kỳ (không theo số tiết), và
  // requireAllPass = Đạt học kỳ khi có đủ số lần kiểm tra, đánh giá (thường xuyên + giữa kỳ + cuối kỳ) và mọi lần đều Đạt.
  // requireAllPass = false: chỉ cần đủ số lần và cuối kỳ Đạt. Cả năm lấy kết quả học kỳ II.
  comment: { regularCount: number; requireAllPass: boolean };
  learning: { TOT: LearningLevelRule; KHA: LearningLevelRule; DAT: LearningLevelRule };
  // Rèn luyện cả năm tính từ hai học kỳ: conductYear[mức học kỳ II][mức học kỳ I].
  conductYear: Record<ResultLevel, Record<ResultLevel, ResultLevel>>;
  maxAbsences: number; // tổng số buổi nghỉ cả năm (có phép + không phép) tối đa để được lên lớp
  retestBelow: number; // môn tính điểm có ĐTB cả năm dưới mốc này được kiểm tra lại
  excellent: { count: number; min: number }; // Học sinh Xuất sắc: ít nhất `count` môn có ĐTB cả năm ≥ `min`
}

export const DEFAULT_RANKING_RULES: RankingRules = {
  comment: { regularCount: 2, requireAllPass: true },
  learning: {
    TOT: { maxCommentFail: 0, minEvery: 6.5, atLeastCount: 6, atLeastMin: 8 },
    KHA: { maxCommentFail: 0, minEvery: 5, atLeastCount: 6, atLeastMin: 6.5 },
    DAT: { maxCommentFail: 1, minEvery: 3.5, atLeastCount: 6, atLeastMin: 5 },
  },
  conductYear: {
    TOT: { TOT: 'TOT', KHA: 'TOT', DAT: 'KHA', CHUA_DAT: 'KHA' },
    KHA: { TOT: 'KHA', KHA: 'KHA', DAT: 'DAT', CHUA_DAT: 'DAT' },
    DAT: { TOT: 'KHA', KHA: 'DAT', DAT: 'DAT', CHUA_DAT: 'DAT' },
    CHUA_DAT: { TOT: 'CHUA_DAT', KHA: 'CHUA_DAT', DAT: 'CHUA_DAT', CHUA_DAT: 'CHUA_DAT' },
  },
  maxAbsences: 45,
  retestBelow: 5,
  excellent: { count: 6, min: 9 },
};

export const RANKING_NOTE =
  'Xếp loại, kết quả cuối năm và danh hiệu tính theo ngưỡng mặc định của Thông tư 22/2021/TT-BGDĐT (Tốt / Khá / Đạt / Chưa đạt; nghỉ quá 45 buổi không được lên lớp). Nhà trường cần đối chiếu với văn bản hiện hành; Ban giám hiệu chỉnh được các ngưỡng.';

export interface RankingRulesDto extends RankingRules {
  isDefault: boolean;
  note: string;
}

const EPS = 1e-9;

// ───────────────────────────── Môn đánh giá bằng nhận xét ─────────────────────────────

// value: Đạt/Chưa đạt (null = chưa đủ dữ liệu); provisional: còn thiếu lần đánh giá bắt buộc.
export interface SubjectVerdictDto {
  value: ScoreVerdict | null;
  provisional: boolean;
  missing: string[];
}

const TYPE_WORD: Record<AssessmentType, string> = { THUONG_XUYEN: 'thường xuyên', GIUA_KY: 'giữa kỳ', CUOI_KY: 'cuối kỳ' };

// Kết quả học kỳ của môn đánh giá bằng nhận xét. GRADED: tính; ABSENT: chờ đánh giá bù; EXEMPT (BGH miễn): bỏ, không thiếu.
export function subjectVerdict(entries: ScoreAverageEntry[], rules: RankingRules = DEFAULT_RANKING_RULES): SubjectVerdictDto {
  const count = (type: AssessmentType, status: ScoreStatus) => entries.filter((e) => e.type === type && e.status === status).length;
  const missing: string[] = [];
  for (const type of ['GIUA_KY', 'CUOI_KY'] as const) {
    if (count(type, 'GRADED') > 0 || count(type, 'EXEMPT') > 0) continue;
    missing.push(count(type, 'ABSENT') > 0 ? `Vắng đánh giá ${TYPE_WORD[type]} (chờ đánh giá bù)` : `Chưa có đánh giá ${TYPE_WORD[type]}`);
  }
  const required = Math.max(0, rules.comment.regularCount - count('THUONG_XUYEN', 'EXEMPT'));
  const regular = count('THUONG_XUYEN', 'GRADED');
  if (regular < required) missing.push(`Thiếu ${required - regular} lần đánh giá thường xuyên (cần ${required})`);

  const graded = entries.filter((e) => e.status === 'GRADED' && e.verdict);
  if (rules.comment.requireAllPass) {
    // Đã có một lần Chưa đạt thì kết quả học kỳ chắc chắn Chưa đạt.
    if (graded.some((e) => e.verdict === 'FAIL')) return { value: 'FAIL', provisional: false, missing: [] };
  } else {
    const final = graded.filter((e) => e.type === 'CUOI_KY');
    if (final.some((e) => e.verdict === 'FAIL')) return { value: 'FAIL', provisional: false, missing: [] };
  }
  if (missing.length > 0) return { value: null, provisional: true, missing };
  return { value: 'PASS', provisional: false, missing: [] };
}

// Cả năm của môn nhận xét: theo kết quả học kỳ II.
export function yearVerdict(hk2: SubjectVerdictDto | null): SubjectVerdictDto {
  if (!hk2) return { value: null, provisional: true, missing: ['Chưa có kết quả học kỳ II'] };
  if (hk2.value === null) return { value: null, provisional: true, missing: hk2.missing.map((m) => `Học kỳ II: ${m}`) };
  return hk2;
}

// ───────────────────────────── Kết quả học tập ─────────────────────────────

// Kết quả một môn dùng để xếp loại. exempt: học sinh được miễn cả môn trong kỳ → không tính.
export interface SubjectResultInput {
  name: string;
  gradingType: GradingType;
  average: number | null;
  verdict: ScoreVerdict | null;
  provisional: boolean;
  missing: string[];
  exempt: boolean;
}

export interface LearningResult {
  level: ResultLevel | null; // null = chưa đủ dữ liệu
  reasons: string[];
}

export function classifyLearning(subjects: SubjectResultInput[], rules: RankingRules = DEFAULT_RANKING_RULES): LearningResult {
  const counted = subjects.filter((s) => !s.exempt);
  if (counted.length === 0) return { level: null, reasons: ['Chưa có môn học nào để xếp loại'] };
  const reasons: string[] = [];
  for (const s of counted) {
    const value = s.gradingType === 'SCORE' ? s.average : s.verdict;
    if (value === null || (s.gradingType === 'SCORE' && s.provisional)) {
      const fallback = s.gradingType === 'SCORE' ? 'chưa có điểm trung bình' : 'chưa có kết quả đánh giá';
      reasons.push(`${s.name}: ${s.missing.length ? s.missing.join('; ') : fallback}`);
    }
  }
  if (reasons.length > 0) return { level: null, reasons };

  const averages = counted.filter((s) => s.gradingType === 'SCORE').map((s) => s.average!);
  const commentFails = counted.filter((s) => s.gradingType === 'COMMENT' && s.verdict === 'FAIL').length;
  for (const level of ['TOT', 'KHA', 'DAT'] as const) {
    const r = rules.learning[level];
    const meets =
      commentFails <= r.maxCommentFail &&
      averages.every((v) => v + EPS >= r.minEvery) &&
      averages.filter((v) => v + EPS >= r.atLeastMin).length >= r.atLeastCount;
    if (meets) return { level, reasons: [] };
  }
  return { level: 'CHUA_DAT', reasons: [] };
}

// Các môn được kiểm tra lại: môn tính điểm có ĐTB cả năm dưới mốc, hoặc môn nhận xét Chưa đạt.
export function retestEligible(s: Pick<SubjectResultInput, 'gradingType' | 'average' | 'verdict' | 'exempt'>, rules: RankingRules = DEFAULT_RANKING_RULES): boolean {
  if (s.exempt) return false;
  if (s.gradingType === 'SCORE') return s.average !== null && s.average + EPS < rules.retestBelow;
  return s.verdict === 'FAIL';
}

// Kết quả học tập sau kiểm tra lại: điểm/kết quả kiểm tra lại thay cho kết quả cả năm của môn đó (môn không kiểm tra lại giữ nguyên).
export function relearning(
  subjects: (SubjectResultInput & { subjectId: string })[],
  retest: { subjectId: string; value: number | null; verdict: ScoreVerdict | null }[],
  rules: RankingRules = DEFAULT_RANKING_RULES,
): LearningResult {
  const byId = new Map(retest.map((r) => [r.subjectId, r]));
  return classifyLearning(
    subjects.map((s) => {
      const r = byId.get(s.subjectId);
      if (!r) return s;
      return s.gradingType === 'SCORE' ? { ...s, average: r.value, provisional: false, missing: [] } : { ...s, verdict: r.verdict, provisional: false, missing: [] };
    }),
    rules,
  );
}

// ───────────────────────────── Rèn luyện ─────────────────────────────

// Rèn luyện cả năm tính từ học kỳ I và học kỳ II (chủ nhiệm không nhập riêng).
export function yearConduct(hk1: ResultLevel | null, hk2: ResultLevel | null, rules: RankingRules = DEFAULT_RANKING_RULES): ResultLevel | null {
  if (!hk1 || !hk2) return null;
  return rules.conductYear[hk2][hk1];
}

// ───────────────────────────── Kết quả cuối năm, danh hiệu ─────────────────────────────

export interface OutcomeResult {
  outcome: YearOutcome | null; // null = chưa đủ dữ liệu
  reasons: string[];
}

export function yearOutcome(
  input: { learning: ResultLevel | null; conduct: ResultLevel | null; absences: number | null; finalGrade: boolean },
  rules: RankingRules = DEFAULT_RANKING_RULES,
): OutcomeResult {
  const reasons: string[] = [];
  if (input.learning === null) reasons.push('Chưa đủ dữ liệu xếp loại học tập cả năm');
  if (input.conduct === null) reasons.push('Chưa có kết quả rèn luyện của cả hai học kỳ');
  if (input.absences === null) reasons.push('Chưa có số buổi nghỉ của cả hai học kỳ');
  if (input.absences !== null && input.absences > rules.maxAbsences) {
    return { outcome: 'O_LAI_LOP', reasons: [`Nghỉ ${input.absences} buổi trong năm (quá ${rules.maxAbsences} buổi)`] };
  }
  if (reasons.length > 0) return { outcome: null, reasons };
  const learnOk = levelAtLeast(input.learning!, 'DAT');
  const conductOk = levelAtLeast(input.conduct!, 'DAT');
  if (learnOk && conductOk) return { outcome: input.finalGrade ? 'HOAN_THANH' : 'LEN_LOP', reasons: [] };
  if (!learnOk && !conductOk) return { outcome: 'KIEM_TRA_LAI_REN_LUYEN_HE', reasons: [] };
  return { outcome: learnOk ? 'REN_LUYEN_HE' : 'KIEM_TRA_LAI', reasons: [] };
}

// Kết quả sau hè: phải đạt MỌI phần đang chờ (kiểm tra lại → học tập từ Đạt; rèn luyện hè → Đạt) mới được lên lớp.
// Đã biết một phần không đạt thì ở lại lớp; còn thiếu kết quả thì giữ trạng thái chờ.
export function summerOutcome(
  initial: YearOutcome | null,
  after: { relearning: ResultLevel | null; summer: ScoreVerdict | null },
  finalGrade: boolean,
): OutcomeResult {
  if (!initial || !PENDING_OUTCOMES.includes(initial)) return { outcome: initial, reasons: [] };
  const checks: (boolean | null)[] = [];
  const reasons: string[] = [];
  if (needsRetest(initial)) {
    checks.push(after.relearning === null ? null : levelAtLeast(after.relearning, 'DAT'));
    if (after.relearning === null) reasons.push('Chờ kết quả kiểm tra lại');
  }
  if (needsSummer(initial)) {
    checks.push(after.summer === null ? null : after.summer === 'PASS');
    if (after.summer === null) reasons.push('Chờ kết quả rèn luyện trong hè');
  }
  if (checks.includes(false)) return { outcome: 'O_LAI_LOP', reasons: [] };
  if (checks.includes(null)) return { outcome: initial, reasons };
  return { outcome: finalGrade ? 'HOAN_THANH' : 'LEN_LOP', reasons: [] };
}

// Danh hiệu cả năm (theo kết quả cả năm, trước kiểm tra lại).
export function studentTitle(
  input: { learning: ResultLevel | null; conduct: ResultLevel | null; yearAverages: number[] },
  rules: RankingRules = DEFAULT_RANKING_RULES,
): StudentTitle | null {
  if (input.learning !== 'TOT' || input.conduct !== 'TOT') return null;
  const high = input.yearAverages.filter((v) => v + EPS >= rules.excellent.min).length;
  return high >= rules.excellent.count ? 'XUAT_SAC' : 'GIOI';
}

// ───────────────────────────── Rèn luyện: DTO ─────────────────────────────

export const CONDUCT_COMMENT_MAX = 500;
export const CONDUCT_ABSENCE_MAX = 200;
export const CONDUCT_REASON_MAX = 300;

export interface ConductRowDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  level: ResultLevel | null; // null = chưa đánh giá
  comment: string | null;
  absencesExcused: number | null;
  absencesUnexcused: number | null;
  updatedAt: string | null;
  ratedByName: string | null;
}

export interface ConductSheetDto {
  classId: string;
  className: string;
  schoolYearName: string;
  semesterId: string;
  semesterName: string;
  view: ScoreView; // HOMEROOM | PRINCIPAL
  deadline: string | null; // hạn chung cuối kỳ của học kỳ
  semesterLocked: boolean;
  reopenedUntil: string | null; // BGH mở lại cho lớp
  reopenReason: string | null;
  canEdit: boolean; // chủ nhiệm, còn hạn (hoặc được mở lại)
  canReopen: boolean; // BGH (assessment:manage)
  finalized: boolean; // đã chốt tổng kết học kỳ: lưu thay đổi sẽ cập nhật bản chụp
  homeroomProblemText: string | null; // bước 52: lớp không có chủ nhiệm hoạt động → không ai nhập được rèn luyện
  rows: ConductRowDto[];
  note: string;
}

export interface ConductEntryInput {
  studentId: string;
  level: ResultLevel | null;
  comment?: string | null;
  absencesExcused: number;
  absencesUnexcused: number;
}

export interface ConductSaveResultDto {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  sheet: ConductSheetDto;
}

// ───────────────────────────── Tổng kết: DTO ─────────────────────────────

export interface TermSubjectResultDto {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  gradingType: GradingType;
  average: number | null;
  verdict: ScoreVerdict | null;
  provisional: boolean;
  missing: string[];
  exempt: boolean;
  retestEligible: boolean; // chỉ cả năm
  retest: { value: number | null; verdict: ScoreVerdict | null } | null; // kết quả kiểm tra lại (chỉ cả năm)
}

export interface TermStudentResultDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  className: string;
  mark: RosterMarkDto | null;
  subjects: (TermSubjectResultDto | null)[]; // cùng thứ tự với subjects của bảng (null: em không học môn này)
  learning: ResultLevel | null;
  learningReasons: string[];
  conduct: ResultLevel | null;
  conductComment: string | null;
  absences: { excused: number; unexcused: number } | null;
  // Chỉ cả năm:
  outcome: YearOutcome | null; // kết quả hiện tại (sau hè nếu đã có)
  initialOutcome: YearOutcome | null; // kết quả lúc tổng kết, trước hè
  outcomeReasons: string[];
  title: StudentTitle | null;
  relearning: ResultLevel | null; // học tập sau kiểm tra lại
  summer: ScoreVerdict | null; // kết quả rèn luyện trong hè
  retestDone: boolean;
  finalizedAt: string | null;
  publishedAt: string | null;
}

export interface TermSubjectColumnDto {
  id: string;
  code: string;
  name: string;
  gradingType: GradingType;
}

export interface ClassTermResultsDto {
  classId: string;
  className: string;
  gradeLevel: number;
  schoolYearName: string;
  yearClosed: boolean; // năm học đã kết thúc: chỉ xem (kết quả sau hè của năm liền trước vẫn nhập được)
  semesterId: string | null; // null = cả năm
  periodName: string;
  view: ScoreView;
  finalized: boolean; // mọi em trong bảng đã có bản chụp
  finalizedAt: string | null;
  publishedAt: string | null;
  locked: boolean; // học kỳ (cả năm: cả hai học kỳ) đã khoá sổ
  canFinalize: boolean;
  canPublish: boolean;
  canEnterSummer: boolean; // BGH nhập kết quả sau hè (cả năm, đã chốt)
  subjects: TermSubjectColumnDto[];
  rows: TermStudentResultDto[];
  note: string;
  formulaNote: string;
}

// Học sinh xem kết quả của mình (chỉ kỳ đã công bố).
export interface MyTermResultsDto {
  studentCode: string;
  fullName: string;
  schoolYearId: string | null;
  schoolYearName: string | null;
  years: ViewableYearDto[]; // năm em xem được (năm trước của chính em)
  periods: { semesterId: string | null; periodName: string; subjects: TermSubjectColumnDto[]; result: TermStudentResultDto }[];
  note: string;
}

export type LevelCounts = Record<ResultLevel | 'NONE', number>;

export interface TermSummaryGroupDto {
  key: string;
  label: string;
  gradeLevel: number | null;
  classId: string | null;
  students: number;
  finalized: number;
  published: number;
  learning: LevelCounts;
  conduct: LevelCounts;
  outcomes: Record<YearOutcome | 'NONE', number>; // chỉ cả năm
  titles: Record<StudentTitle, number>; // chỉ cả năm
}

export interface TermSummaryStudentDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  classId: string;
  className: string;
  gradeLevel: number;
  learning: ResultLevel | null;
  conduct: ResultLevel | null;
  outcome: YearOutcome | null;
  title: StudentTitle | null;
}

export interface TermSummaryDto {
  schoolYearId: string;
  schoolYearName: string;
  yearClosed: boolean;
  years: ViewableYearDto[];
  semesterId: string | null;
  periodName: string;
  locked: boolean;
  semesters: { id: string; name: string; locked: boolean }[];
  canFinalize: boolean;
  canPublish: boolean;
  school: TermSummaryGroupDto;
  byGrade: TermSummaryGroupDto[];
  byClass: TermSummaryGroupDto[];
  students: TermSummaryStudentDto[]; // chỉ cả năm: em có kết quả khác lên lớp hoặc có danh hiệu
  // Bước 52: lớp còn em chưa có rèn luyện mà lớp không có chủ nhiệm hoạt động → không ai nhập được, không chốt đủ được.
  blockedClasses: TermBlockedClassDto[];
  note: string;
}

export interface TermBlockedClassDto {
  classId: string;
  className: string;
  gradeLevel: number;
  problem: HomeroomProblem;
  problemText: string; // "Chưa có chủ nhiệm", "Chủ nhiệm đã bị khoá (…)"
  missingConduct: number; // số em chưa có rèn luyện của kỳ
}

export interface TermActionResultDto {
  classes: number;
  students: number;
  insufficient: number; // số em chưa đủ dữ liệu lúc chốt
  // Bước 52: lớp có em thiếu rèn luyện vì lớp không có chủ nhiệm hoạt động (nói rõ nguyên nhân thay vì chỉ "thiếu dữ liệu").
  noHomeroom: { className: string; problemText: string; missingConduct: number }[];
}

export const TERM_RETEST_NOTE =
  'Chỉ kiểm tra lại các môn có điểm trung bình cả năm dưới 5,0 hoặc môn nhận xét Chưa đạt; điểm kiểm tra lại thay cho kết quả cả năm của môn đó khi xếp loại lại. Em vừa kiểm tra lại vừa rèn luyện hè phải đạt cả hai mới được lên lớp.';
