// Kết thúc năm học và chuyển sang năm mới (bước 35): hàm thuần gợi ý lớp kế tiếp, phân nhóm học sinh theo kết quả
// cuối năm, gợi ý năm học mới; kiểu dữ liệu của trình hướng dẫn. Mọi quyết định cuối cùng do BGH sửa tay ở bảng xem trước.
import type { EnrollmentStatus } from './academic.js';
import { PENDING_OUTCOMES, type YearOutcome } from './ranking.js';
import type { ClassSessions } from './timetable.js';

export const MAX_GRADE_LEVEL = 12;

// ───────────── Lớp kế tiếp ─────────────

export interface NextClassName {
  // Tên gợi ý ở năm mới; null = lớp cuối cấp, không có lớp kế tiếp (học sinh ra trường).
  name: string | null;
  // Tên không bắt đầu bằng số khối (vd. "Chuyên Toán"): giữ nguyên tên, BGH cần kiểm tra lại.
  unusual: boolean;
}

// 10A1 → 11A1, 11 Toán → 12 Toán, 12A1 → null. Tên lạ giữ nguyên tên và đánh dấu để kiểm tra.
export function nextClassName(name: string, gradeLevel: number, maxLevel = MAX_GRADE_LEVEL): NextClassName {
  if (gradeLevel >= maxLevel) return { name: null, unusual: false };
  const trimmed = name.trim();
  const match = /^(\d{1,2})(.*)$/.exec(trimmed);
  if (match && Number(match[1]) === gradeLevel) return { name: `${gradeLevel + 1}${match[2]}`, unusual: false };
  return { name: trimmed, unusual: true };
}

// ───────────── Phân nhóm học sinh ─────────────

export const ROLLOVER_GROUPS = ['PROMOTE', 'REPEAT', 'PENDING', 'GRADUATE', 'LEFT'] as const;
export type RolloverGroup = (typeof ROLLOVER_GROUPS)[number];
export const ROLLOVER_GROUP_NAMES: Record<RolloverGroup, string> = {
  PROMOTE: 'Lên lớp',
  REPEAT: 'Ở lại lớp',
  PENDING: 'Chờ xếp lớp',
  GRADUATE: 'Ra trường',
  LEFT: 'Không đưa sang',
};

export interface RolloverGroupInput {
  status: EnrollmentStatus; // trạng thái trong lớp ở năm cũ
  outcome: YearOutcome | null; // kết quả cuối năm hiện tại (sau hè nếu đã nhập); null = chưa có
  gradeLevel: number;
}

// Nhóm mặc định của một học sinh:
// - đã nghỉ / chuyển trường (hoặc đã ra trường) → không đưa sang;
// - chưa có kết quả, chờ kiểm tra lại / rèn luyện hè → chờ xếp lớp;
// - ở lại lớp → lớp cùng khối; lên lớp → lớp kế tiếp, lớp cuối cấp thì ra trường.
export function rolloverGroup(input: RolloverGroupInput, maxLevel = MAX_GRADE_LEVEL): RolloverGroup {
  if (input.status !== 'STUDYING') return 'LEFT';
  if (!input.outcome || PENDING_OUTCOMES.includes(input.outcome)) return 'PENDING';
  if (input.outcome === 'O_LAI_LOP') return 'REPEAT';
  return input.gradeLevel >= maxLevel ? 'GRADUATE' : 'PROMOTE';
}

// Môn lựa chọn có ĐTB cả năm dưới mốc (mặc định 5,0, khoá `academic.elective_review_below`): để BGH xem lại tổ hợp.
export function lowElectives(electives: { average: number | null }[], below: number): number {
  return electives.filter((e) => e.average !== null && e.average < below).length;
}

// ───────────── Năm học mới ─────────────

// "2026-2027" → "2027-2028"; tên khác thì nối "(mới)" để BGH tự sửa.
export function suggestYearName(name: string): string {
  const match = /^(\d{4})\s*-\s*(\d{4})$/.exec(name.trim());
  if (!match) return `${name.trim()} (mới)`.slice(0, 20);
  return `${Number(match[1]) + 1}-${Number(match[2]) + 1}`;
}

// Cộng số năm cho ngày dạng yyyy-MM-dd; 29/02 sang năm không nhuận thành 28/02.
export function shiftIsoDay(iso: string, years: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const year = y + years;
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return `${year}-${String(m).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

// ───────────── Kiểm tra năm cũ ─────────────

export const ROLLOVER_CHECKS = [
  'SEMESTER_UNLOCKED',
  'YEAR_NOT_FINALIZED',
  'UNPUBLISHED_ASSESSMENTS',
  'PENDING_ADJUSTMENTS',
  'INCOMPLETE_RESULTS',
  'UNPUBLISHED_RESULTS',
  'DRAFT_TIMETABLES',
] as const;
export type RolloverCheckKey = (typeof ROLLOVER_CHECKS)[number];
// Hai mục đầu bắt buộc phải xong (không bỏ qua được); các mục sau BGH bỏ qua được nếu ghi lý do.
export const ROLLOVER_HARD_CHECKS: readonly RolloverCheckKey[] = ['SEMESTER_UNLOCKED', 'YEAR_NOT_FINALIZED'];
export const ROLLOVER_CHECK_NAMES: Record<RolloverCheckKey, string> = {
  SEMESTER_UNLOCKED: 'Học kỳ chưa khoá sổ',
  YEAR_NOT_FINALIZED: 'Lớp chưa chốt tổng kết cả năm',
  UNPUBLISHED_ASSESSMENTS: 'Đợt thi còn lớp chưa công bố điểm',
  PENDING_ADJUSTMENTS: 'Đề nghị điều chỉnh điểm chờ duyệt',
  INCOMPLETE_RESULTS: 'Học sinh "chưa đủ dữ liệu" ở tổng kết cả năm',
  UNPUBLISHED_RESULTS: 'Lớp chưa công bố tổng kết cả năm',
  DRAFT_TIMETABLES: 'Thời khoá biểu nháp',
};

export interface RolloverCheckItemDto {
  key: RolloverCheckKey;
  label: string;
  count: number;
  hard: boolean;
  details: string[]; // tối đa 50 dòng mô tả (tên lớp, mã đợt…), không có điểm hay mức xếp loại
}

export interface RolloverYearRef {
  id: string;
  name: string;
  startDate: string;
  endDate: string;
}

export interface RolloverCheckDto {
  fromYear: RolloverYearRef | null;
  items: RolloverCheckItemDto[]; // chỉ các mục còn dở (count > 0)
  // Đã có lần chuyển chưa hoàn tác từ năm này.
  alreadyRolled: boolean;
}

// ───────────── Kế hoạch (trình hướng dẫn gửi lên) ─────────────

export interface RolloverSemesterInput {
  number: number;
  name: string;
  startDate: string;
  endDate: string;
}

export interface RolloverClassInput {
  key: string; // khoá tạm trong trình hướng dẫn (lớp chưa có id)
  fromClassId: string | null; // lớp năm cũ dựng ra lớp này (lớp kế tiếp hoặc lớp 10 cùng tên); null = lớp thêm tay
  name: string;
  gradeLevel: number;
  subjectCombo: string | null;
  sessions: ClassSessions;
  homeroomTeacherId: string | null;
}

export const ROLLOVER_ACTIONS = ['CLASS', 'PENDING', 'GRADUATE'] as const;
export type RolloverAction = (typeof ROLLOVER_ACTIONS)[number];

export interface RolloverStudentInput {
  studentId: string;
  action: RolloverAction;
  classKey: string | null; // khi action = CLASS
  note: string | null; // lý do xếp khác gợi ý (tuỳ chọn), lưu ở ghi chú bản ghi trong lớp năm mới
}

export interface RolloverOverrideInput {
  fromClassId: string;
  subjectId: string;
  toClassKey: string;
  periodsPerWeek: number;
}

export interface RolloverAssignmentInput {
  classKey: string;
  subjectId: string;
  teacherId: string;
  semesterNumber: number | null; // null = cả năm
  periodsPerWeek: number;
}

export interface RolloverPlanInput {
  skips: { key: RolloverCheckKey; reason: string }[];
  year: { name: string; startDate: string; endDate: string; semesters: RolloverSemesterInput[] };
  classes: RolloverClassInput[];
  students: RolloverStudentInput[];
  copyGradeQuotas: boolean;
  overrides: RolloverOverrideInput[];
  assignments: RolloverAssignmentInput[];
}

// ───────────── Gợi ý ban đầu (GET /rollover/draft) ─────────────

export interface RolloverElectiveDto {
  subjectId: string;
  subjectName: string;
  average: number | null; // ĐTB cả năm theo bản chụp tổng kết
}

export interface RolloverDraftStudentDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  fromClassId: string;
  fromClassName: string;
  gradeLevel: number;
  status: EnrollmentStatus;
  outcome: YearOutcome | null;
  group: RolloverGroup;
  // Lớp gợi ý (khoá lớp trong `classes`); null khi chờ xếp, ra trường, không đưa sang hoặc không tìm được lớp.
  suggestedClassKey: string | null;
  electives: RolloverElectiveDto[];
  lowElectives: number; // số môn lựa chọn có ĐTB cả năm < mốc
}

export interface RolloverDraftOverrideDto {
  fromClassId: string;
  fromClassName: string;
  subjectId: string;
  subjectName: string;
  periodsPerWeek: number;
  toClassKey: string | null; // lớp kế tiếp (null: lớp cuối cấp, không gán được)
}

export interface RolloverDraftAssignmentDto extends RolloverAssignmentInput {
  teacherName: string;
  subjectName: string;
  fromClassName: string;
}

export interface RolloverDraftDto {
  check: RolloverCheckDto;
  year: RolloverPlanInput['year'];
  classes: (RolloverClassInput & { fromClassName: string | null; unusualName: boolean; homeroomName: string | null })[];
  students: RolloverDraftStudentDto[];
  electiveBelow: number;
  gradeQuotas: number; // số dòng định mức theo khối sẽ chép
  overrides: RolloverDraftOverrideDto[];
  // Phân công gợi ý được dựng ở server theo lớp kế tiếp; trình hướng dẫn gọi lại khi đổi danh sách lớp.
  assignments: RolloverDraftAssignmentDto[];
  skippedAssignments: { className: string; subjectName: string; reason: string }[];
  teachers: { id: string; name: string; locked: boolean; inactive: boolean }[]; // inactive: bị khoá hoặc không còn là giáo viên (bước 52)
}

// ───────────── Xem trước và kết quả ─────────────

export interface RolloverSummaryDto {
  promote: number;
  repeat: number;
  pending: number;
  graduate: number;
  left: number;
  reassigned: number; // xếp vào lớp khác lớp gợi ý (vd. xếp lại theo tổ hợp)
  classes: number;
  gradeQuotas: number;
  overrides: number;
  assignments: number;
}

export interface RolloverPreviewClassDto {
  key: string;
  name: string;
  gradeLevel: number;
  homeroomName: string | null;
  students: { studentId: string; studentCode: string; fullName: string; fromClassName: string; reassigned: boolean }[];
}

export interface RolloverPreviewDto {
  ok: boolean;
  errors: string[];
  warnings: string[];
  summary: RolloverSummaryDto;
  classes: RolloverPreviewClassDto[];
}

export interface RolloverStatusDto {
  currentYear: { id: string; name: string } | null;
  latest: {
    id: string;
    fromYearName: string;
    toYearName: string;
    performedAt: string;
    performedByName: string | null;
    undoneAt: string | null;
    // Chỉ khi người xem có `score:read:all` (BGH); ADMIN chỉ thấy trạng thái lần chuyển.
    summary: RolloverSummaryDto | null;
    undoUntil: string;
    canUndo: boolean;
    undoBlockers: string[];
  } | null;
  pendingCount: number | null; // số em chờ xếp lớp (chỉ BGH)
  canRun: boolean; // academic:manage + score:read:all
}

export interface RolloverPendingStudentDto {
  studentId: string;
  studentCode: string;
  fullName: string;
  fromClassId: string;
  fromClassName: string;
  gradeLevel: number;
  outcome: YearOutcome | null;
  group: RolloverGroup;
  suggestedClassId: string | null;
  electives: RolloverElectiveDto[];
  lowElectives: number;
}

export interface RolloverPendingDto {
  fromYearName: string | null;
  toYearName: string | null;
  electiveBelow: number;
  students: RolloverPendingStudentDto[];
  classes: { id: string; name: string; gradeLevel: number }[];
}

export interface RolloverPlaceInput {
  items: { studentId: string; action: 'CLASS' | 'GRADUATE'; classId: string | null; note: string | null }[];
}

// Năm học người dùng được xem (bộ chọn năm học ở các trang điểm, tổng kết, lớp chủ nhiệm).
export interface ViewableYearDto {
  id: string;
  name: string;
  isCurrent: boolean;
  closed: boolean; // năm đã kết thúc: chỉ xem
}

export const PAST_YEAR_NOTE = 'Năm học này đã kết thúc: chỉ xem được, không sửa điểm, rèn luyện, phân công hay lớp.';
