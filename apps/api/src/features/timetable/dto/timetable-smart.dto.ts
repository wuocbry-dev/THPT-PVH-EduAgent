import { ABSENCE_SESSIONS, SUGGEST_TIME_LIMIT_SEC, SUGGEST_WEIGHT_MAX, TIMETABLE_MAX_PERIODS } from '@pvh/shared';
import { z } from 'zod';

// Bước 40 – gợi ý xếp lịch, khoá ô, giáo viên nghỉ, dạy thay theo ngày.

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD')
  .refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)), 'Ngày không hợp lệ');
const weight = z.number().min(0).max(SUGGEST_WEIGHT_MAX);
const period = z.number().int().min(1).max(TIMETABLE_MAX_PERIODS);
const reason = z.string().trim().max(200).nullish();

export const suggestSchema = z.object({
  semesterId: id,
  // Phiên bản gốc (cùng học kỳ): chỉ giữ các ô đã khoá của nó.
  baseVersionId: id.nullish(),
  name: z.string().trim().min(1).max(120).optional(),
  weights: z.object({ gaps: weight, maxPerDay: weight, sameDay: weight, double: weight, balance: weight }),
  maxSameSubjectPerDay: z.number().int().min(1).max(4).default(2),
  seed: z.number().int().min(1).max(2_147_483_647).optional(),
  timeLimitSec: z.number().int().min(5).max(SUGGEST_TIME_LIMIT_SEC).default(SUGGEST_TIME_LIMIT_SEC),
});
export type SuggestInput = z.infer<typeof suggestSchema>;

export const suggestionsQuerySchema = z.object({ semesterId: id.optional() });
export type SuggestionsQuery = z.infer<typeof suggestionsQuerySchema>;

export const lockSchema = z.object({ locked: z.boolean() });
export type LockInput = z.infer<typeof lockSchema>;

export const absenceSchema = z
  .object({
    teacherId: id,
    fromDate: date,
    toDate: date,
    session: z.enum(ABSENCE_SESSIONS).default('FULL_DAY'),
    reason,
  })
  .refine((v) => v.fromDate <= v.toDate, { message: 'Ngày kết thúc phải từ ngày bắt đầu trở đi', path: ['toDate'] });
export type AbsenceInput = z.infer<typeof absenceSchema>;

export const rangeQuerySchema = z
  .object({ from: date, to: date, teacherId: id.optional() })
  .refine((v) => v.from <= v.to, { message: 'Khoảng ngày không hợp lệ', path: ['to'] });
export type RangeQuery = z.infer<typeof rangeQuerySchema>;

export const absentLessonsQuerySchema = z
  .object({ teacherId: id, from: date, to: date, session: z.enum(ABSENCE_SESSIONS).default('FULL_DAY') })
  .refine((v) => v.from <= v.to, { message: 'Khoảng ngày không hợp lệ', path: ['to'] });
export type AbsentLessonsQuery = z.infer<typeof absentLessonsQuerySchema>;

export const substitutionItemSchema = z.object({
  date,
  period,
  classId: id,
  // Rỗng = để tiết trống (lớp tự học).
  substituteTeacherId: id.nullable(),
  reason,
});
export type SubstitutionItem = z.infer<typeof substitutionItemSchema>;

export const createSubstitutionsSchema = z.object({
  items: z.array(substitutionItemSchema).min(1).max(60),
  // Người dạy thay đã khai bận tiết đó: BGH xác nhận (chỉ cảnh báo, như xếp tay ở bước 17).
  confirmUnavailable: z.boolean().optional(),
});
export type CreateSubstitutionsInput = z.infer<typeof createSubstitutionsSchema>;

export const updateSubstitutionSchema = z.object({
  substituteTeacherId: id.nullable(),
  confirmUnavailable: z.boolean().optional(),
});
export type UpdateSubstitutionInput = z.infer<typeof updateSubstitutionSchema>;

export const monthQuerySchema = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Tháng phải có dạng YYYY-MM') });
export type MonthQuery = z.infer<typeof monthQuerySchema>;
