import type { ViewableYearDto } from './rollover.js';
// Đợt thi/kiểm tra và nhập điểm (bước 18). Điểm là dữ liệu nhạy cảm: ADMIN, AI Agent, Telegram không đọc/ghi điểm.
import type { EnrollmentStatus, GradingType } from './academic.js';
import type { SubjectVerdictDto } from './ranking.js';

// Học sinh không còn học ở lớp đang xem (bước 33): đã nghỉ/chuyển trường, hoặc đã chuyển sang lớp khác.
// Dòng vẫn hiện (mờ) để giữ lịch sử, nhưng không tính vào sĩ số, tiến độ, thống kê của lớp.
export interface RosterMarkDto {
  leftStatus: EnrollmentStatus | null; // khác null: đã nghỉ/chuyển trường/ra trường
  leftAt: string | null; // YYYY-MM-DD
  movedToClassName: string | null; // đã chuyển sang lớp này
}

export const ASSESSMENT_TYPES = ['THUONG_XUYEN', 'GIUA_KY', 'CUOI_KY'] as const;
export type AssessmentType = (typeof ASSESSMENT_TYPES)[number];
export const ASSESSMENT_TYPE_NAMES: Record<AssessmentType, string> = {
  THUONG_XUYEN: 'Thường xuyên',
  GIUA_KY: 'Giữa kỳ',
  CUOI_KY: 'Cuối kỳ',
};
// Tiền tố của mã đợt thi: KT-2026-HK1-TOAN-10A1-003, GK-2026-HK1-TOAN-K10.
export const ASSESSMENT_CODE_PREFIX: Record<AssessmentType, string> = { THUONG_XUYEN: 'KT', GIUA_KY: 'GK', CUOI_KY: 'CK' };
export const ASSESSMENT_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,39}$/;

export const ASSESSMENT_CLASS_STATUSES = ['DRAFT', 'PUBLISHED'] as const;
export type AssessmentClassStatus = (typeof ASSESSMENT_CLASS_STATUSES)[number];
export const ASSESSMENT_CLASS_STATUS_NAMES: Record<AssessmentClassStatus, string> = {
  DRAFT: 'Nháp',
  PUBLISHED: 'Đã công bố',
};

// GRADED: có điểm. ABSENT: vắng vì lý do ngoài ý muốn (ốm, tai nạn…), giáo viên ghi kèm lý do, không tính là 0.
// EXEMPT: miễn, chỉ Ban giám hiệu đặt. Hai trạng thái sau không có điểm.
export const SCORE_STATUSES = ['GRADED', 'ABSENT', 'EXEMPT'] as const;
export type ScoreStatus = (typeof SCORE_STATUSES)[number];
export const SCORE_STATUS_NAMES: Record<ScoreStatus, string> = { GRADED: 'Có điểm', ABSENT: 'Vắng (có lý do)', EXEMPT: 'Miễn' };

// Môn đánh giá bằng nhận xét (bước 34): mỗi lần kiểm tra, đánh giá ghi Đạt/Chưa đạt thay cho điểm số
// (scores.verdict; scores.value để trống). Excel nhận "Đ"/"CĐ".
export const SCORE_VERDICTS = ['PASS', 'FAIL'] as const;
export type ScoreVerdict = (typeof SCORE_VERDICTS)[number];
export const SCORE_VERDICT_NAMES: Record<ScoreVerdict, string> = { PASS: 'Đạt', FAIL: 'Chưa đạt' };
export const SCORE_VERDICT_SHORT: Record<ScoreVerdict, string> = { PASS: 'Đ', FAIL: 'CĐ' };

export type ParsedVerdict = { ok: true; value: ScoreVerdict | null } | { ok: false; error: string };

// "Đ", "Đạt", "D", "PASS" → Đạt; "CĐ", "Chưa đạt", "CD", "FAIL" → Chưa đạt; chuỗi rỗng = chưa đánh giá.
export function parseVerdict(input: string | number | null | undefined): ParsedVerdict {
  if (input === null || input === undefined) return { ok: true, value: null };
  const text = String(input)
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replaceAll('Đ', 'D')
    .replace(/\s+/g, '');
  if (text === '') return { ok: true, value: null };
  if (['D', 'DAT', 'PASS'].includes(text)) return { ok: true, value: 'PASS' };
  if (['CD', 'CHUADAT', 'FAIL'].includes(text)) return { ok: true, value: 'FAIL' };
  return { ok: false, error: 'Môn đánh giá bằng nhận xét chỉ nhận Đ (Đạt) hoặc CĐ (Chưa đạt)' };
}

export const SCORE_NOTE_MAX = 200;
export const SCORE_IMPORT_MAX_ROWS = 200;

export type ParsedScore = { ok: true; value: number | null } | { ok: false; error: string };

// Chuẩn hoá điểm nhập vào: chấp nhận dấu phẩy hoặc chấm ("8,5" = 8.5), tối đa 2 chữ số thập phân, 0–10.
// Chuỗi rỗng = chưa có điểm (value null). Dùng chung cho lưới nhập (web) và API.
export function parseScore(input: string | number | null | undefined): ParsedScore {
  if (input === null || input === undefined) return { ok: true, value: null };
  const text = String(input).trim().replace(',', '.');
  if (text === '') return { ok: true, value: null };
  if (!/^-?(\d+\.?\d*|\.\d+)$/.test(text)) return { ok: false, error: 'Điểm phải là số từ 0 đến 10' };
  const value = Number(text);
  if (value < 0) return { ok: false, error: 'Điểm không được âm' };
  if (value > 10) return { ok: false, error: 'Điểm tối đa là 10' };
  if (/\.\d{3,}$/.test(text)) return { ok: false, error: 'Điểm có tối đa 2 chữ số thập phân' };
  return { ok: true, value: value + 0 }; // "-0" → 0
}

// Hiển thị điểm theo kiểu Việt Nam: 8.5 → "8,5".
export const formatScore = (value: string | number | null): string =>
  value === null || value === '' ? '' : String(Number(value)).replace('.', ',');

export interface AssessmentClassDto {
  classId: string;
  className: string;
  status: AssessmentClassStatus;
  publishedAt: string | null;
  students: number;
  entered: number; // số học sinh đã có điểm hoặc ghi chú vắng/miễn
}

export interface AssessmentDto {
  id: string;
  code: string;
  type: AssessmentType;
  semesterId: string;
  semesterName: string;
  schoolYearName: string;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  gradeLevel: number | null; // đợt chung của BGH cho một khối
  testDate: string; // YYYY-MM-DD
  description: string | null;
  entryDeadline: string | null; // ISO; quá hạn thì giáo viên không sửa được (điều chỉnh sau hạn: bước 19)
  createdById: string;
  createdByName: string;
  createdAt: string;
  // Bước 36: đợt tạo nhầm được huỷ (không tính ĐTB, xếp loại, tiến độ, thống kê; vẫn tra cứu được).
  status: AssessmentStatus;
  cancelledAt: string | null;
  cancelledByName: string | null;
  cancelReason: string | null;
  classes: AssessmentClassDto[];
}

export const ASSESSMENT_STATUSES = ['ACTIVE', 'CANCELLED'] as const;
export type AssessmentStatus = (typeof ASSESSMENT_STATUSES)[number];

// Xem trước khi huỷ đợt (bước 36): số học sinh có điểm, và tác động lên tổng kết đã chốt (tính lại bản chụp).
export interface AssessmentCancelPreviewDto {
  published: boolean; // đợt đã công bố ở ít nhất một lớp: chỉ BGH huỷ được, lý do bắt buộc
  studentsWithScores: number;
  finalizedStudents: number; // em có bản tổng kết đã chốt bị ảnh hưởng
  changedResults: number; // em đổi xếp loại học tập hoặc kết quả cuối năm
  becomeInsufficient: number; // em thành "chưa đủ dữ liệu" (vd. môn nhận xét thiếu số lần đánh giá)
  publishedResults: number; // em có tổng kết đã công bố sẽ được báo cập nhật
}

export interface ScoreRowDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  value: string | null; // "8.5"
  verdict: ScoreVerdict | null; // môn đánh giá bằng nhận xét
  status: ScoreStatus | null; // null = chưa nhập
  note: string | null;
  updatedAt: string | null;
  mark: RosterMarkDto | null; // null = đang học ở lớp này
  enteredInClassName: string | null; // điểm được nhập ở lớp khác (đợt chung của khối, trước khi chuyển lớp)
  editable: boolean; // lớp này nhập/sửa được ô này (điểm nhập ở lớp khác thì chỉ xem)
}

export interface ScoreSheetDto {
  assessment: AssessmentDto;
  gradingType: GradingType; // COMMENT: lưới chọn Đạt/Chưa đạt
  classId: string;
  className: string;
  status: AssessmentClassStatus;
  publishedAt: string | null;
  deadlinePassed: boolean; // quá hạn có hiệu lực hoặc học kỳ đã khoá sổ
  effectiveDeadline: string | null; // hạn riêng của đợt, không có thì hạn chung theo học kỳ–loại (bước 19)
  semesterLocked: boolean;
  yearClosed: boolean; // năm học đã kết thúc: chỉ xem (bước 35)
  adjustOpenUntil: string | null; // năm cũ: BGH đang mở lại điều chỉnh điểm cho lớp tới lúc này
  canEdit: boolean; // giáo viên được phân công, chưa quá hạn
  canExempt: boolean; // BGH (assessment:manage)
  canPublish: boolean;
  rows: ScoreRowDto[];
  counts: { students: number; graded: number; absent: number; exempt: number; missing: number };
}

// Mở lại điều chỉnh điểm cho một lớp của năm học đã kết thúc (bước 35).
export interface AdjustmentReopenDto {
  id: string;
  classId: string;
  className: string;
  schoolYearName: string;
  reason: string;
  until: string;
  openedAt: string;
  openedByName: string;
}

export interface ScoreEntryInput {
  studentId: string;
  value: string | number | null; // "8,5" | 8.5 | null (xoá điểm); môn nhận xét: "PASS" | "FAIL" (hoặc "Đ"/"CĐ")
  status?: 'GRADED' | 'ABSENT';
  note?: string | null;
}

export interface ScoreSaveResultDto {
  created: number;
  updated: number;
  deleted: number;
  unchanged: number;
  sheet: ScoreSheetDto;
}

export type ScoreImportRowStatus = 'ok' | 'skip' | 'error';
export interface ScoreImportRowDto {
  row: number;
  studentCode: string;
  fullName: string;
  value: string | null;
  note: string | null;
  status: ScoreImportRowStatus;
  message: string | null;
}

export interface ScoreImportPreviewDto {
  previewId: string;
  assessmentId: string;
  classId: string;
  total: number;
  ok: number;
  skipped: number;
  errors: number;
  rows: ScoreImportRowDto[];
  expiresAt: string;
}

// Ngữ cảnh trang nhập điểm: học kỳ của năm hiện hành và các lớp–môn giáo viên được phân công.
export interface ScoreTeachingPairDto {
  classId: string;
  className: string;
  gradeLevel: number;
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  gradingType: GradingType;
  semesterId: string | null; // null = phân công cả năm
}

export interface ScoreContextDto {
  schoolYearId: string | null;
  schoolYearName: string | null;
  semesters: { id: string; number: number; name: string; startDate: string; endDate: string }[];
  currentSemesterId: string | null;
  pairs: ScoreTeachingPairDto[]; // rỗng với người không phải giáo viên
  subjects: { id: string; code: string; name: string; gradingType: GradingType }[]; // cho BGH tạo đợt chung
  canManage: boolean;
  canReadAll: boolean; // BGH (score:read:all)
  homeroomClasses: { id: string; name: string }[]; // lớp chủ nhiệm của giáo viên trong năm đang xem (bước 19)
  years: ViewableYearDto[]; // bộ chọn năm học (bước 35)
  yearClosed: boolean; // năm đang xem đã kết thúc: chỉ xem
}

export interface ScoreProgressClassDto extends AssessmentClassDto {
  teacherName: string | null;
}

export interface ScoreProgressDto {
  assessments: (Omit<AssessmentDto, 'classes'> & { classes: ScoreProgressClassDto[] })[];
  totals: { assessments: number; classes: number; complete: number; published: number };
  // Bước 53: lớp–môn còn thiếu cột thường xuyên theo TT22 trong học kỳ (chỉ số lượng cột, không điểm).
  regularGaps: RegularGapRowDto[];
}

export interface RegularGapRowDto {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  present: number;
  required: number;
  missing: number;
  text: string; // "Toán: còn thiếu 1 cột thường xuyên"
}

// ───────────────────────────── Bước 19: điểm trung bình, xem điểm, khoá sổ, điều chỉnh ─────────────────────────────

// Công thức điểm trung bình môn. Mặc định theo Thông tư 22/2021/TT-BGDĐT (THCS, THPT):
//   ĐTB môn học kỳ = (tổng điểm thường xuyên + 2 × giữa kỳ + 3 × cuối kỳ) / (số điểm thường xuyên + 5)
//   số điểm thường xuyên tối thiểu: 2 (môn 35 tiết/năm ≈ 1 tiết/tuần), 3 (70 tiết/năm ≈ 2 tiết/tuần), 4 (trên 70 tiết/năm)
//   ĐTB môn cả năm = (ĐTB học kỳ I + 2 × ĐTB học kỳ II) / 3, làm tròn 1 chữ số thập phân.
// Đây là MẶC ĐỊNH và cấu hình được (khoá `scores.formula`); nhà trường cần đối chiếu với văn bản hiện hành.
export interface ScoreFormula {
  weights: Record<AssessmentType, number>; // hệ số theo loại đợt
  regularMin: { maxPeriodsPerWeek: number; count: number }[]; // số cột thường xuyên tối thiểu theo số tiết/tuần (tăng dần)
  regularMinOther: number; // khi số tiết/tuần lớn hơn mọi mốc ở trên (hoặc chưa rõ số tiết)
  yearWeights: [number, number]; // hệ số học kỳ I, học kỳ II khi tính cả năm
  decimals: number; // số chữ số thập phân khi làm tròn (1 hoặc 2)
}

export const DEFAULT_SCORE_FORMULA: ScoreFormula = {
  weights: { THUONG_XUYEN: 1, GIUA_KY: 2, CUOI_KY: 3 },
  regularMin: [
    { maxPeriodsPerWeek: 1, count: 2 },
    { maxPeriodsPerWeek: 2, count: 3 },
  ],
  regularMinOther: 4,
  yearWeights: [1, 2],
  decimals: 1,
};

export const SCORE_FORMULA_NOTE =
  'Điểm trung bình tính theo công thức mặc định của Thông tư 22/2021/TT-BGDĐT (thường xuyên hệ số 1, giữa kỳ hệ số 2, cuối kỳ hệ số 3; cả năm = (HK I + 2 × HK II) / 3). Nhà trường cần đối chiếu với văn bản hiện hành; Ban giám hiệu chỉnh được công thức.';

export interface ScoreAverageEntry {
  type: AssessmentType;
  value: number | null;
  verdict?: ScoreVerdict | null;
  status: ScoreStatus;
}

// value: điểm trung bình (null = chưa có điểm nào để tính); provisional: còn thiếu cột bắt buộc → "tạm tính".
export interface ScoreAverageDto {
  value: number | null;
  provisional: boolean;
  missing: string[];
}

// Số tuần thực học mỗi năm dùng để đối chiếu mốc TT22 (theo số tiết/năm) với mốc theo số tiết/tuần của công thức:
//   ≤ 1 tiết/tuần  ≈ ≤ 35 tiết/năm  → 2 cột thường xuyên;
//   ≤ 2 tiết/tuần  ≈ ≤ 70 tiết/năm  → 3 cột;
//   > 2 tiết/tuần  ≈ > 70 tiết/năm  → 4 cột.
// Số tiết/tuần lấy theo thứ tự ghi đè lớp → định mức khối → phân công (như ĐTB).
export const SCHOOL_WEEKS_PER_YEAR = 35;

export function requiredRegularCount(formula: ScoreFormula, periodsPerWeek: number | null): number {
  if (periodsPerWeek === null) return formula.regularMinOther;
  const step = [...formula.regularMin]
    .sort((a, b) => a.maxPeriodsPerWeek - b.maxPeriodsPerWeek)
    .find((s) => periodsPerWeek <= s.maxPeriodsPerWeek);
  return step ? step.count : formula.regularMinOther;
}

// Làm tròn nửa lên (8,25 → 8,3), tránh lỗi số thực (8,249999…).
export function roundScore(value: number, decimals: number): number {
  const f = 10 ** decimals;
  return Math.round(value * f + 1e-9) / f;
}

const TYPE_WORD: Record<AssessmentType, string> = { THUONG_XUYEN: 'thường xuyên', GIUA_KY: 'giữa kỳ', CUOI_KY: 'cuối kỳ' };

// ĐTB môn của một học sinh trong một học kỳ. GRADED: tính; ABSENT (vắng có lý do): chưa tính, chờ kiểm tra bù;
// EXEMPT (BGH miễn): bỏ khỏi cả tử và mẫu, không tính là thiếu.
export function subjectAverage(
  entries: ScoreAverageEntry[],
  periodsPerWeek: number | null,
  formula: ScoreFormula = DEFAULT_SCORE_FORMULA,
): ScoreAverageDto {
  const missing: string[] = [];
  const count = (type: AssessmentType, status: ScoreStatus) => entries.filter((e) => e.type === type && e.status === status).length;

  for (const type of ['GIUA_KY', 'CUOI_KY'] as const) {
    if (count(type, 'GRADED') > 0 || count(type, 'EXEMPT') > 0) continue;
    missing.push(count(type, 'ABSENT') > 0 ? `Vắng kiểm tra ${TYPE_WORD[type]} (chờ kiểm tra bù)` : `Chưa có điểm ${TYPE_WORD[type]}`);
  }
  const required = Math.max(0, requiredRegularCount(formula, periodsPerWeek) - count('THUONG_XUYEN', 'EXEMPT'));
  const regular = count('THUONG_XUYEN', 'GRADED');
  if (regular < required) missing.push(`Thiếu ${required - regular} điểm thường xuyên (cần tối thiểu ${required})`);

  // Cộng bằng số nguyên (phần trăm điểm) để không lệch do số thực.
  let num = 0;
  let den = 0;
  for (const e of entries) {
    if (e.status !== 'GRADED' || e.value === null) continue;
    const w = formula.weights[e.type];
    num += Math.round(e.value * 100) * w;
    den += w;
  }
  return { value: den === 0 ? null : roundScore(num / den / 100, formula.decimals), provisional: missing.length > 0, missing };
}

// ĐTB môn cả năm từ hai ĐTB học kỳ (đã làm tròn). Thiếu một học kỳ thì chưa tính.
export function yearAverage(
  hk1: ScoreAverageDto | null,
  hk2: ScoreAverageDto | null,
  formula: ScoreFormula = DEFAULT_SCORE_FORMULA,
): ScoreAverageDto {
  if (hk1?.value == null || hk2?.value == null) {
    const missing: string[] = [];
    if (hk1?.value == null) missing.push('Chưa có điểm trung bình học kỳ I');
    if (hk2?.value == null) missing.push('Chưa có điểm trung bình học kỳ II');
    return { value: null, provisional: true, missing };
  }
  const [w1, w2] = formula.yearWeights;
  const provisional = hk1.provisional || hk2.provisional;
  return {
    value: roundScore((w1 * hk1.value + w2 * hk2.value) / (w1 + w2), formula.decimals),
    provisional,
    missing: provisional ? ['Điểm trung bình học kỳ còn tạm tính'] : [],
  };
}

export interface ScoreFormulaDto extends ScoreFormula {
  isDefault: boolean;
  note: string;
}

// ── Sổ điểm một lớp–môn–học kỳ ──

// Ai đang xem: giáo viên bộ môn được phân công, giáo viên chủ nhiệm (chỉ điểm đã công bố), Ban giám hiệu.
export type ScoreView = 'TEACHER' | 'HOMEROOM' | 'PRINCIPAL';

export interface GradebookColumnDto {
  assessmentId: string;
  code: string;
  type: AssessmentType;
  testDate: string;
  status: AssessmentClassStatus;
  deadline: string | null; // hạn có hiệu lực: hạn riêng của đợt, không có thì hạn chung theo học kỳ–loại đợt
  locked: boolean; // quá hạn hoặc học kỳ đã khoá sổ: chỉ sửa qua đề nghị điều chỉnh
  fromClassName: string | null; // đợt của lớp cũ của học sinh chuyển đến (chỉ xem ở lớp này)
  cancelled: boolean; // bước 36: đợt đã huỷ (gạch ngang, không tính ĐTB)
  cancelReason: string | null;
}

export interface GradebookCellDto {
  value: string | null;
  verdict: ScoreVerdict | null;
  status: ScoreStatus | null;
  note: string | null;
  pendingAdjustmentId: string | null;
  enteredInClassName: string | null; // điểm được nhập ở lớp khác lớp đang xem
}

export interface GradebookRowDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  cells: GradebookCellDto[]; // cùng thứ tự với columns
  // Môn tính điểm: ĐTB tính từ mọi điểm của học sinh trong môn–học kỳ (cùng hàm với trang điểm của học sinh).
  average: ScoreAverageDto | null;
  verdict: SubjectVerdictDto | null; // môn đánh giá bằng nhận xét: kết quả học kỳ (subjectVerdict)
  mark: RosterMarkDto | null;
}

export interface GradebookDto {
  classId: string;
  className: string;
  subjectId: string;
  subjectName: string;
  gradingType: GradingType;
  semesterId: string;
  semesterName: string;
  schoolYearName: string;
  view: ScoreView;
  publishedOnly: boolean;
  periodsPerWeek: number | null;
  requiredRegular: number;
  regularGap: RegularGapDto; // bước 53: số cột thường xuyên đang có / cần theo TT22
  semesterLocked: boolean;
  canRequestAdjustment: boolean;
  teacherName: string | null; // giáo viên dạy lớp–môn ở học kỳ này (bước 36)
  columns: GradebookColumnDto[];
  rows: GradebookRowDto[];
  formulaNote: string;
}

// ── Bảng điểm tổng hợp một lớp (mọi môn tính điểm) ──

export interface ClassSummaryDto {
  classId: string;
  className: string;
  schoolYearName: string;
  semesterId: string | null; // null = cả năm
  periodName: string;
  view: ScoreView;
  publishedOnly: boolean;
  subjects: { id: string; code: string; name: string; gradingType: GradingType }[];
  rows: {
    studentId: string;
    studentCode: string;
    fullName: string;
    averages: (ScoreAverageDto | null)[]; // cùng thứ tự với subjects; null với môn nhận xét
    verdicts: (SubjectVerdictDto | null)[]; // cùng thứ tự với subjects; chỉ môn nhận xét
    mark: RosterMarkDto | null;
  }[];
  formulaNote: string;
}

// ── Kết quả học tập của một học sinh trong năm học hiện hành ──

export interface StudentScoreEntryDto {
  assessmentId: string;
  code: string;
  type: AssessmentType;
  testDate: string;
  value: string | null;
  verdict: ScoreVerdict | null;
  status: ScoreStatus;
  note: string | null;
  published: boolean;
  // Bước 37: điểm đã công bố rồi được sửa (lần sửa gần nhất sau lúc công bố, từ score_history); null nếu chưa sửa.
  editedAt: string | null;
}

export interface StudentSubjectReportDto {
  subjectId: string;
  subjectCode: string;
  subjectName: string;
  gradingType: GradingType;
  entries: StudentScoreEntryDto[];
  average: ScoreAverageDto | null; // null với môn đánh giá bằng nhận xét
  verdict: SubjectVerdictDto | null; // chỉ môn đánh giá bằng nhận xét
}

export interface StudentReportDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  className: string | null;
  schoolYearId: string | null;
  schoolYearName: string | null;
  years: ViewableYearDto[]; // học sinh: năm em xem được (năm trước của chính em)
  publishedOnly: boolean;
  semesters: { semesterId: string; semesterName: string; subjects: StudentSubjectReportDto[] }[];
  year: { subjectId: string; subjectName: string; gradingType: GradingType; average: ScoreAverageDto | null; verdict: SubjectVerdictDto | null }[];
  formulaNote: string;
}

// ── Thống kê cho BGH: chỉ dùng điểm đã công bố ──

// Phổ điểm theo ĐTB môn học kỳ: [0; 3,5), [3,5; 5), [5; 6,5), [6,5; 8), [8; 10].
export const SCORE_BUCKETS = [
  { label: 'Dưới 3,5', min: 0 },
  { label: '3,5 – dưới 5', min: 3.5 },
  { label: '5 – dưới 6,5', min: 5 },
  { label: '6,5 – dưới 8', min: 6.5 },
  { label: 'Từ 8 trở lên', min: 8 },
] as const;

export function bucketOf(value: number): number {
  let index = 0;
  SCORE_BUCKETS.forEach((b, i) => {
    if (value >= b.min) index = i;
  });
  return index;
}

export interface ScoreStatGroupDto {
  key: string;
  label: string;
  gradeLevel: number | null;
  classId: string | null;
  subjectId: string | null;
  averaged: number; // số học sinh có ĐTB
  provisional: number; // trong đó còn tạm tính
  mean: number | null;
  below5: number;
  buckets: number[]; // theo SCORE_BUCKETS
}

export interface ScoreStatsDto {
  semesterId: string;
  semesterName: string;
  schoolYearName: string;
  byClassSubject: ScoreStatGroupDto[];
  bySubject: ScoreStatGroupDto[]; // theo môn trong từng khối
  byClass: ScoreStatGroupDto[]; // gộp mọi môn của lớp
  byGrade: ScoreStatGroupDto[];
  note: string; // quy ước đếm học sinh (bước 33)
}

export const SCORE_STATS_NOTE =
  'Mỗi học sinh được tính một lần, theo lớp của em lúc cuối học kỳ (học kỳ chưa kết thúc thì theo lớp hiện tại). Học sinh đã nghỉ học hoặc chuyển trường trước khi kết thúc học kỳ không được tính.';

// ── Hạn nhập điểm và khoá sổ ──

export interface ScoreLockDto {
  semesterId: string;
  semesterName: string;
  locked: boolean;
  lockedAt: string | null;
  lockedByName: string | null;
  reason: string | null;
  deadlines: { type: AssessmentType; deadline: string | null }[];
}

// ── Đề nghị điều chỉnh điểm sau hạn ──

export const SCORE_ADJUSTMENT_STATUSES = ['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'] as const;
export type ScoreAdjustmentStatus = (typeof SCORE_ADJUSTMENT_STATUSES)[number];
export const SCORE_ADJUSTMENT_STATUS_NAMES: Record<ScoreAdjustmentStatus, string> = {
  PENDING: 'Chờ duyệt',
  APPROVED: 'Đã duyệt',
  REJECTED: 'Từ chối',
  CANCELLED: 'Đã huỷ',
};
export const SCORE_REASON_MAX = 300;

export interface ScoreAdjustmentDto {
  id: string;
  status: ScoreAdjustmentStatus;
  assessmentId: string;
  assessmentCode: string;
  assessmentType: AssessmentType;
  subjectName: string;
  semesterName: string;
  classId: string;
  className: string;
  studentId: string;
  studentCode: string;
  studentName: string;
  oldValue: string | null;
  oldVerdict: ScoreVerdict | null;
  oldStatus: ScoreStatus | null;
  newValue: string | null;
  newVerdict: ScoreVerdict | null;
  newStatus: ScoreStatus | null; // null = xoá điểm
  newNote: string | null;
  reason: string;
  requestedById: string;
  requestedByName: string;
  requestedAt: string;
  reviewedByName: string | null;
  reviewedAt: string | null;
  reviewNote: string | null;
}

// ───────────── Bước 53: nhắc thiếu cột thường xuyên (chỉ cảnh báo, không chặn nhập hay tính ĐTB) ─────────────

export interface RegularGapDto {
  present: number; // số cột thường xuyên đang có của lớp–môn–học kỳ (bỏ đợt đã huỷ)
  required: number; // theo TT22 (requiredRegularCount) cho MỌI môn, kể cả môn nhận xét
  missing: number;
  text: string; // "Cột thường xuyên học kỳ này: 2/3" (+ ghi chú của môn nhận xét)
}

// Môn nhận xét: lời nhắc theo TT22 nhưng xếp loại hiện vẫn tính theo `DEFAULT_RANKING_RULES.comment.regularCount` (BGH quyết
// có đổi hay không), nên câu nhắc ghi rõ cả hai con số khi khác nhau.
export function regularGap(
  formula: ScoreFormula,
  periodsPerWeek: number | null,
  present: number,
  comment?: { ruleCount: number } | null,
): RegularGapDto {
  const required = requiredRegularCount(formula, periodsPerWeek);
  const missing = Math.max(0, required - present);
  let text = `Cột thường xuyên học kỳ này: ${present}/${required}`;
  if (comment && comment.ruleCount !== required) text += ` (theo TT22 cần ${required} cột; xếp loại hiện tính tối thiểu ${comment.ruleCount})`;
  return { present, required, missing, text };
}

// Câu nhắc ngắn cho danh sách (phiếu liên lạc, tiến độ): "Toán: còn thiếu 1 cột thường xuyên".
export function regularGapLine(subjectName: string, gap: Pick<RegularGapDto, 'missing' | 'required'>, comment?: { ruleCount: number } | null): string | null {
  if (gap.missing <= 0) return null;
  const note = comment && comment.ruleCount !== gap.required ? ` (theo TT22 cần ${gap.required} cột; xếp loại hiện tính tối thiểu ${comment.ruleCount})` : '';
  return `${subjectName}: còn thiếu ${gap.missing} cột thường xuyên${note}`;
}

// Câu hướng dẫn trên trang Nhập điểm/Sổ điểm của giáo viên (bước 53).
export const SCORE_SCOPE_HINT = 'Bạn chỉ nhập và xem điểm lớp–môn được phân công. Thiếu lớp? Liên hệ Ban giám hiệu (Phân công giảng dạy).';
