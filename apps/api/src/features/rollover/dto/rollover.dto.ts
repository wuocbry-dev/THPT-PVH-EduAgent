import { CLASS_SESSIONS, ROLLOVER_ACTIONS, ROLLOVER_CHECKS } from '@pvh/shared';
import { z } from 'zod';

// Trình hướng dẫn "Kết thúc năm học" (bước 35).
const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
const isoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày không hợp lệ (yyyy-MM-dd)');
const key = z.string().trim().min(1).max(40);
const reason = z.string().trim().min(5, 'Lý do cần ít nhất 5 ký tự').max(300, 'Lý do tối đa 300 ký tự');

export const rolloverPlanSchema = z.object({
  skips: z.array(z.object({ key: z.enum(ROLLOVER_CHECKS), reason })).max(ROLLOVER_CHECKS.length),
  year: z.object({
    name: z
      .string()
      .trim()
      .regex(/^\d{4}-\d{4}$/, 'Tên năm học dạng 2027-2028')
      .refine((v) => Number(v.slice(5)) === Number(v.slice(0, 4)) + 1, 'Năm sau phải hơn năm trước 1 năm'),
    startDate: isoDay,
    endDate: isoDay,
    semesters: z
      .array(z.object({ number: z.number().int().min(1).max(2), name: z.string().trim().min(1).max(40), startDate: isoDay, endDate: isoDay }))
      .length(2, 'Năm học mới cần đúng hai học kỳ'),
  }),
  classes: z
    .array(
      z.object({
        key,
        fromClassId: id.nullable(),
        name: z.string().trim().min(1, 'Tên lớp không được trống').max(20, 'Tên lớp tối đa 20 ký tự'),
        gradeLevel: z.number().int().min(1).max(12),
        subjectCombo: z.string().trim().max(100).nullable(),
        sessions: z.enum(CLASS_SESSIONS),
        homeroomTeacherId: id.nullable(),
      }),
    )
    .max(300),
  students: z
    .array(
      z.object({
        studentId: id,
        action: z.enum(ROLLOVER_ACTIONS),
        classKey: key.nullable(),
        note: z.string().trim().max(300).nullable(),
      }),
    )
    .max(20_000),
  copyGradeQuotas: z.boolean(),
  overrides: z
    .array(z.object({ fromClassId: id, subjectId: id, toClassKey: key, periodsPerWeek: z.number().int().min(0).max(20) }))
    .max(2_000),
  assignments: z
    .array(
      z.object({
        classKey: key,
        subjectId: id,
        teacherId: id,
        semesterNumber: z.number().int().min(1).max(2).nullable(),
        periodsPerWeek: z.number().int().min(1, 'Số tiết/tuần từ 1').max(20, 'Số tiết/tuần tối đa 20'),
      }),
    )
    .max(5_000),
});
export type RolloverPlan = z.infer<typeof rolloverPlanSchema>;

export const rolloverPlaceSchema = z.object({
  items: z
    .array(
      z.object({
        studentId: id,
        action: z.enum(['CLASS', 'GRADUATE']),
        classId: id.nullable(),
        note: z.string().trim().max(300).nullable(),
      }),
    )
    .min(1, 'Chưa chọn học sinh nào')
    .max(1_000),
});
export type RolloverPlace = z.infer<typeof rolloverPlaceSchema>;
