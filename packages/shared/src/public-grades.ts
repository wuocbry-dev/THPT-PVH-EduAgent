import type { ClassSessions } from './timetable.js';

// Bước 57 – mục "Khối lớp" của website công khai (GET /api/public/grades). Chỉ tổng số và thông tin chung của lớp:
// KHÔNG BAO GIỜ có tên/mã học sinh, giáo viên chủ nhiệm, sĩ số từng lớp, id nội bộ, điểm, thời khoá biểu, phân công.

export const PUBLIC_GRADE_LEVELS = [10, 11, 12] as const;
export type PublicGradeLevel = (typeof PUBLIC_GRADE_LEVELS)[number];

export interface PublicGradeClassDto {
  name: string;
  sessions: ClassSessions;
  subjectCombo: string | null; // lớp 10 mới chưa có tổ hợp
}

export interface PublicGradeSubjectDto {
  name: string;
  periodsPerWeek: number; // định mức theo khối của năm hiện hành (số mẫu, xem PUBLIC_GRADE_PLAN_NOTE)
  elective: boolean;
}

export interface PublicGradeDto {
  level: PublicGradeLevel;
  classCount: number;
  studentCount: number; // học sinh đang học, tài khoản chưa khoá
  classes: PublicGradeClassDto[]; // sắp tên tự nhiên (10A2 trước 10A10)
  subjects: PublicGradeSubjectDto[]; // môn bắt buộc trước, môn lựa chọn sau
  libraryCount: number; // tài liệu khách xem được có khối nội dung = level (khớp /thu-vien?khoi=N)
}

export interface PublicGradesDto {
  schoolYear: string | null; // tên năm học hiện hành; không có thì null và 3 khối rỗng
  grades: PublicGradeDto[]; // luôn đủ 3 khối 10, 11, 12
}

// Buổi học hiển thị ngắn ở trang công khai (bảng tên một chỗ, không viết rải ở component).
export const PUBLIC_SESSION_LABELS: Record<ClassSessions, string> = {
  MORNING: 'Sáng',
  AFTERNOON: 'Chiều',
  BOTH: 'Cả ngày',
};

export const PUBLIC_GRADE_PLAN_NOTE = 'Số tiết/tuần theo kế hoạch giáo dục của nhà trường, có thể điều chỉnh.';
export const GRADE_NO_CLASS_NOTE = 'Chưa có lớp trong năm học này';

// Đọc khối từ tham số URL (trang /khoi-lop/[khoi], /thu-vien?khoi=): chỉ nhận đúng "10", "11", "12".
export function parseGradeLevel(value: unknown): PublicGradeLevel | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (typeof raw !== 'string' || !/^1[0-2]$/.test(raw)) return null;
  return Number(raw) as PublicGradeLevel;
}

// So tên lớp tự nhiên: "10A2" trước "10A10", không phân biệt hoa thường.
const classCollator = new Intl.Collator('vi', { numeric: true, sensitivity: 'base' });
export const compareClassNames = (a: string, b: string): number => classCollator.compare(a, b);

const YEAR_NAME = /^\s*(\d{4})\s*[-–—]\s*(\d{4})\s*$/;

// Câu cho khối chưa có lớp. Chỉ đoán năm mở khối khi các khối đang có lớp liền nhau từ khối 10 (trường mở dần từng
// khối) và khối cần báo cao hơn khối cao nhất: khối 10 có lớp, năm 2026–2027 → "Khối 11 bắt đầu từ năm học 2027–2028".
// Trường hợp khác (thiếu khối giữa, khối thấp hơn khối đang có, tên năm lạ, chưa có năm/lớp) dùng câu dự phòng.
// Khối đã có lớp → null.
export function gradeOpeningNote(level: number, schoolYearName: string | null, levelsWithClasses: readonly number[]): string | null {
  const levels = [...new Set(levelsWithClasses)].sort((a, b) => a - b);
  if (levels.includes(level)) return null;
  const match = schoolYearName ? YEAR_NAME.exec(schoolYearName) : null;
  if (!match || levels.length === 0) return GRADE_NO_CLASS_NOTE;
  const start = Number(match[1]);
  if (Number(match[2]) !== start + 1) return GRADE_NO_CLASS_NOTE;
  const contiguousFrom10 = levels[0] === 10 && levels.every((l, i) => l === 10 + i);
  const highest = levels[levels.length - 1];
  if (!contiguousFrom10 || level <= highest) return GRADE_NO_CLASS_NOTE;
  const from = start + (level - highest);
  return `Khối ${level} bắt đầu từ năm học ${from}–${from + 1}`;
}

// Khối mở mặc định của mục "Khối lớp": khối nhỏ nhất đang có lớp, chưa có thì khối 10.
export function defaultGradeLevel(grades: readonly Pick<PublicGradeDto, 'level' | 'classCount'>[] | null | undefined): PublicGradeLevel {
  const found = grades?.filter((g) => g.classCount > 0).sort((a, b) => a.level - b.level)[0];
  return found?.level ?? 10;
}
