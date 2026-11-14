import { CLASS_SESSIONS, CLASS_STUDENT_FILTERS, GRADING_TYPES, LEAVE_STATUSES, SEMESTER_NUMBERS } from '@pvh/shared';
import { z } from 'zod';

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
const name = (label: string, max: number) =>
  z.string().trim().min(1, `Chưa nhập ${label}`).max(max, `${label} tối đa ${max} ký tự`);
const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Ngày không hợp lệ');
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => v || null)
    .nullable();

const rangeOk = (v: { startDate?: string; endDate?: string }) => !v.startDate || !v.endDate || v.startDate <= v.endDate;
const RANGE_MSG = { message: 'Ngày kết thúc phải sau ngày bắt đầu', path: ['endDate'] };

export const schoolYearSchema = z
  .object({
    name: name('tên năm học', 20).regex(/^\d{4}-\d{4}$/, 'Tên năm học có dạng 2026-2027'),
    startDate: date,
    endDate: date,
    isCurrent: z.boolean().optional(),
  })
  .refine(rangeOk, RANGE_MSG);
export type SchoolYearInput = z.infer<typeof schoolYearSchema>;

export const updateSchoolYearSchema = z
  .object({
    name: name('tên năm học', 20).regex(/^\d{4}-\d{4}$/, 'Tên năm học có dạng 2026-2027').optional(),
    startDate: date.optional(),
    endDate: date.optional(),
    isCurrent: z.boolean().optional(),
  })
  .refine(rangeOk, RANGE_MSG);
export type UpdateSchoolYearInput = z.infer<typeof updateSchoolYearSchema>;

export const semesterQuerySchema = z.object({ schoolYearId: id.optional() });
export type SemesterQuery = z.infer<typeof semesterQuerySchema>;

export const semesterSchema = z
  .object({
    schoolYearId: id,
    number: z.number().int().refine((n) => (SEMESTER_NUMBERS as readonly number[]).includes(n), 'Học kỳ là 1 hoặc 2'),
    startDate: date,
    endDate: date,
  })
  .refine(rangeOk, RANGE_MSG);
export type SemesterInput = z.infer<typeof semesterSchema>;

export const updateSemesterSchema = z
  .object({ startDate: date.optional(), endDate: date.optional() })
  .refine(rangeOk, RANGE_MSG);
export type UpdateSemesterInput = z.infer<typeof updateSemesterSchema>;

export const departmentSchema = z.object({ name: name('tên tổ chuyên môn', 100) });
export type DepartmentInput = z.infer<typeof departmentSchema>;

export const subjectSchema = z.object({
  code: name('mã môn', 20).transform((v) => v.toUpperCase()).refine((v) => /^[A-Z0-9_-]+$/.test(v), 'Mã môn chỉ gồm chữ, số, gạch'),
  name: name('tên môn', 100),
  departmentId: id.nullable().optional(),
  gradingType: z.enum(GRADING_TYPES).default('SCORE'),
  isElective: z.boolean().default(false),
  // Bước 40: loại phòng bộ môn (chọn trong các loại phòng đang có, server kiểm), ưu tiên tiết đôi.
  roomKind: z.string().trim().min(1).max(50).nullish(),
  prefersDouble: z.boolean().default(false),
});
export type SubjectInput = z.infer<typeof subjectSchema>;

export const updateSubjectSchema = z.object({
  name: name('tên môn', 100).optional(),
  departmentId: id.nullable().optional(),
  gradingType: z.enum(GRADING_TYPES).optional(),
  isElective: z.boolean().optional(),
  roomKind: z.string().trim().min(1).max(50).nullish(),
  prefersDouble: z.boolean().optional(),
});
export type UpdateSubjectInput = z.infer<typeof updateSubjectSchema>;

export const roomSchema = z.object({
  name: name('tên phòng', 100),
  kind: optionalText(50).optional(),
});
export type RoomInput = z.infer<typeof roomSchema>;
export const updateRoomSchema = roomSchema.partial();
export type UpdateRoomInput = z.infer<typeof updateRoomSchema>;

export const classQuerySchema = z.object({ schoolYearId: id.optional() });
export type ClassQuery = z.infer<typeof classQuerySchema>;

const className = name('tên lớp', 20).regex(/^[0-9A-Za-zÀ-ỹ._ -]+$/u, 'Tên lớp chỉ gồm chữ, số, dấu gạch');

export const classSchema = z.object({
  name: className,
  gradeLevel: z.number().int().min(10).max(12),
  schoolYearId: id.optional(), // bỏ trống = năm học hiện hành
  subjectCombo: optionalText(100).optional(),
  homeroomTeacherId: id.nullable().optional(),
  sessions: z.enum(CLASS_SESSIONS).optional(),
});
export type ClassInput = z.infer<typeof classSchema>;

export const updateClassSchema = z.object({
  name: className.optional(),
  subjectCombo: optionalText(100).optional(),
  homeroomTeacherId: id.nullable().optional(),
  sessions: z.enum(CLASS_SESSIONS).optional(),
});
export type UpdateClassInput = z.infer<typeof updateClassSchema>;

export const transferStudentSchema = z.object({
  classId: id,
  effectiveDate: date.optional(), // bỏ trống = hôm nay
  reason: optionalText(500).optional(),
  // Chuyển sang lớp khác khối phải xác nhận lại (bước 33).
  confirmCrossGrade: z.boolean().optional(),
});
export type TransferStudentInput = z.infer<typeof transferStudentSchema>;

// Cho nghỉ học / chuyển trường (bước 33): ra trường do bước chuyển năm học đặt, không chọn ở đây.
export const leaveStudentSchema = z.object({
  status: z.enum(LEAVE_STATUSES, { message: 'Chọn "Nghỉ học" hoặc "Chuyển trường"' }),
  leftAt: date,
  note: z.string().trim().min(1, 'Cần ghi lý do').max(500, 'Lý do tối đa 500 ký tự'),
  lockAccount: z.boolean().optional(),
});
export type LeaveStudentInput = z.infer<typeof leaveStudentSchema>;

export const classStudentsQuerySchema = z.object({ status: z.enum(CLASS_STUDENT_FILTERS).optional() });
export type ClassStudentsQuery = z.infer<typeof classStudentsQuerySchema>;

// Chỉnh buổi học hàng loạt theo khối hoặc theo danh sách lớp (năm học hiện hành nếu bỏ trống).
export const bulkSessionsSchema = z
  .object({
    schoolYearId: id.optional(),
    gradeLevel: z.number().int().min(10).max(12).optional(),
    classIds: z.array(id).min(1).max(200).optional(),
    sessions: z.enum(CLASS_SESSIONS),
  })
  .refine((v) => v.gradeLevel !== undefined || v.classIds !== undefined, { message: 'Chọn khối hoặc danh sách lớp' });
export type BulkSessionsInput = z.infer<typeof bulkSessionsSchema>;

// GET /academic/me: năm học đang xem cho danh sách lớp chủ nhiệm (bước 35); bỏ trống = năm hiện hành.
export const meQuerySchema = z.object({ schoolYearId: id.optional() });
export type MeQuery = z.infer<typeof meQuerySchema>;
