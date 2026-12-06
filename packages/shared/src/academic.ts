// Dữ liệu học vụ gốc (bước 14): năm học, lớp, môn, hồ sơ giáo viên/học sinh, nhập danh sách, mã kích hoạt.
// Chỉ lưu dữ liệu tối thiểu: không có thông tin gia đình, địa chỉ, CCCD hay điểm số.

export const GENDERS = ['MALE', 'FEMALE'] as const;
export type Gender = (typeof GENDERS)[number];
export const GENDER_NAMES: Record<Gender, string> = { MALE: 'Nam', FEMALE: 'Nữ' };

export const GRADING_TYPES = ['SCORE', 'COMMENT'] as const;
export type GradingType = (typeof GRADING_TYPES)[number];
export const GRADING_TYPE_NAMES: Record<GradingType, string> = {
  SCORE: 'Tính điểm số',
  COMMENT: 'Nhận xét',
};

export const SEMESTER_NUMBERS = [1, 2] as const;

// Trạng thái của học sinh trong lớp (bước 33), tách khỏi trạng thái tài khoản: nghỉ học vẫn giữ lịch sử và điểm.
export const ENROLLMENT_STATUSES = ['STUDYING', 'TRANSFERRED_OUT', 'DROPPED', 'GRADUATED'] as const;
export type EnrollmentStatus = (typeof ENROLLMENT_STATUSES)[number];
export const ENROLLMENT_STATUS_NAMES: Record<EnrollmentStatus, string> = {
  STUDYING: 'Đang học',
  TRANSFERRED_OUT: 'Chuyển trường',
  DROPPED: 'Nghỉ học',
  GRADUATED: 'Đã ra trường',
};
// Hai trạng thái chọn được khi "Cho nghỉ học / chuyển trường" (ra trường do bước chuyển năm học đặt).
export const LEAVE_STATUSES = ['DROPPED', 'TRANSFERRED_OUT'] as const;
export type LeaveStatus = (typeof LEAVE_STATUSES)[number];
// Bộ lọc danh sách lớp: mặc định chỉ học sinh đang học.
export const CLASS_STUDENT_FILTERS = ['studying', 'left', 'all'] as const;
export type ClassStudentFilter = (typeof CLASS_STUDENT_FILTERS)[number];

export interface SchoolYearDto {
  id: string;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
  isCurrent: boolean;
}

export interface SemesterDto {
  id: string;
  schoolYearId: string;
  number: number; // 1 | 2
  name: string;
  startDate: string;
  endDate: string;
}

export interface GradeDto {
  id: string;
  level: number; // 10 | 11 | 12
  name: string;
}

export interface DepartmentDto {
  id: string;
  name: string;
}

export interface SubjectDto {
  id: string;
  code: string;
  name: string;
  departmentId: string | null;
  departmentName: string | null;
  gradingType: GradingType;
  isElective: boolean; // môn lựa chọn (bước 35: rà soát tổ hợp khi chuyển năm học)
  // Bước 40 (gợi ý xếp lịch): mọi tiết cần phòng loại này (một trong các rooms.kind); ưu tiên tiết đôi.
  roomKind: string | null;
  prefersDouble: boolean;
}

export interface RoomDto {
  id: string;
  name: string;
  kind: string | null;
}

import type { ClassSessions } from './timetable.js';

// Bước 52 – lớp có chủ nhiệm hoạt động: NONE = chưa gán; INACTIVE = chủ nhiệm bị khoá hoặc không còn là giáo viên.
// Lớp như vậy không ai nhập được rèn luyện, nên không chốt được tổng kết cho tới khi gán chủ nhiệm mới.
export type HomeroomProblem = 'NONE' | 'INACTIVE';
export const HOMEROOM_PROBLEM_CONSEQUENCE = 'không ai nhập được rèn luyện cho tới khi gán chủ nhiệm mới';
// Lọc danh sách lớp ở Học vụ: `?chu-nhiem=thieu`.
export const HOMEROOM_MISSING_FILTER = 'thieu';

export interface ClassDto {
  id: string;
  name: string;
  gradeId: string;
  gradeLevel: number;
  schoolYearId: string;
  schoolYearName: string;
  subjectCombo: string | null;
  homeroomTeacherId: string | null;
  homeroomTeacherName: string | null;
  // Bước 52: lớp chưa có chủ nhiệm hoạt động (null = bình thường) và câu hiển thị ("Chưa có chủ nhiệm", "Chủ nhiệm đã bị khoá"…).
  homeroomProblem: HomeroomProblem | null;
  homeroomProblemText: string | null;
  studentCount: number;
  // Lớp học buổi nào (thời khoá biểu).
  sessions: ClassSessions;
}

export interface ClassStudentDto {
  userId: string;
  studentCode: string;
  fullName: string;
  birthDate: string | null;
  gender: Gender | null;
  status: 'ACTIVE' | 'LOCKED' | 'PENDING';
  lastLoginAt: string | null; // lần đăng nhập thành công gần nhất (từ nhật ký), cho giáo viên chủ nhiệm theo dõi
  enrollmentStatus: EnrollmentStatus;
  leftAt: string | null; // YYYY-MM-DD, khi đã nghỉ/chuyển trường
  enrollmentNote: string | null;
  transfers: number; // số lần chuyển lớp trong năm học (lịch sử ở GET /academic/students/:userId/transfers)
}

// Một lần chuyển lớp (bảng class_transfers).
export interface ClassTransferDto {
  id: string;
  schoolYearName: string;
  fromClassId: string;
  fromClassName: string;
  toClassId: string;
  toClassName: string;
  effectiveDate: string; // YYYY-MM-DD
  reason: string | null;
  performedByName: string | null;
  createdAt: string;
}

export interface StudentEnrollmentHistoryDto {
  userId: string;
  studentCode: string;
  fullName: string;
  className: string | null; // lớp năm học hiện hành
  enrollmentStatus: EnrollmentStatus | null;
  leftAt: string | null;
  enrollmentNote: string | null;
  transfers: ClassTransferDto[]; // mới nhất trước
}

export interface TeacherOptionDto {
  userId: string;
  teacherCode: string;
  fullName: string;
}

// ───────────────────────────── Nhập danh sách từ Excel ─────────────────────────────

export const ROSTER_KINDS = ['STUDENT', 'TEACHER'] as const;
export type RosterKind = (typeof ROSTER_KINDS)[number];

export const ROSTER_MAX_BYTES = 2 * 1024 * 1024;
export const ROSTER_MAX_ROWS = 3000;
export const ACTIVATION_CODE_TTL_DAYS = 14;

export const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type RosterRowStatus = 'ok' | 'skip' | 'error';

export interface RosterPreviewRow {
  row: number; // số dòng trong file (dòng tiêu đề là 1)
  status: RosterRowStatus;
  messages: string[];
  code: string;
  fullName: string;
  className: string | null; // học sinh: lớp; giáo viên: lớp chủ nhiệm
  email: string | null;
  department: string | null;
}

export interface RosterPreviewDto {
  previewId: string;
  kind: RosterKind;
  total: number;
  ok: number;
  skipped: number;
  errors: number;
  rows: RosterPreviewRow[];
  expiresAt: string;
}

// Phiếu tài khoản: mã kích hoạt gốc chỉ có trong phản hồi lúc phát hành, không lưu và không xem lại được.
export interface AccountSlipDto {
  userId: string;
  loginId: string; // mã học sinh / mã giáo viên
  fullName: string;
  className: string | null;
  email: string | null;
  activationCode: string; // dạng XXXXX-XXXXX
  expiresAt: string;
}

export interface RosterConfirmDto {
  created: number;
  skipped: number;
  slips: AccountSlipDto[];
}

// GET /api/academic/me – thông tin học vụ của chính người đăng nhập (trang tổng quan cổng học sinh/giáo viên).
export interface MyAcademicDto {
  studentCode: string | null;
  teacherCode: string | null;
  schoolYearName: string | null; // năm học hiện hành
  className: string | null; // học sinh: lớp đang học
  homeroomTeacherName: string | null; // học sinh: giáo viên chủ nhiệm lớp mình
  // Học sinh: trạng thái trong lớp năm hiện hành; khác STUDYING thì cổng học sinh chỉ còn Hồ sơ và Điểm (bước 33).
  enrollmentStatus: EnrollmentStatus | null;
  leftAt: string | null;
  // Học sinh không có lớp ở năm hiện hành (bước 35): trạng thái lấy theo năm gần nhất (vd. GRADUATED), hoặc đang chờ xếp lớp.
  lastSchoolYearName: string | null;
  pendingPlacement: boolean;
  homeroomClasses: { id: string; name: string; studentCount: number }[]; // giáo viên: lớp chủ nhiệm (năm đang xem)
}

// GET /api/system/overview – số liệu toàn trường cho trang tổng quan của Ban giám hiệu.
export interface SchoolOverviewDto {
  schoolYearName: string | null;
  classes: number;
  students: number;
  teachers: number;
  classesWithoutHomeroom: number; // bước 52: lớp năm hiện hành chưa có chủ nhiệm hoạt động
}
