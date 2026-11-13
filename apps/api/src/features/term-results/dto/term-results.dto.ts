import { CONDUCT_ABSENCE_MAX, CONDUCT_COMMENT_MAX, CONDUCT_REASON_MAX, RESULT_LEVELS, SCORE_VERDICTS } from '@pvh/shared';
import { z } from 'zod';

// Bước 34 – rèn luyện (chủ nhiệm), tổng kết, chốt/công bố, kết quả sau hè (BGH).
const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
const absences = z
  .number({ error: 'Số buổi nghỉ phải là số' })
  .int('Số buổi nghỉ phải là số nguyên')
  .min(0, 'Số buổi nghỉ không âm')
  .max(CONDUCT_ABSENCE_MAX, `Số buổi nghỉ tối đa ${CONDUCT_ABSENCE_MAX} trong một học kỳ`);
const reason = z.string().trim().min(5, 'Lý do cần ít nhất 5 ký tự').max(CONDUCT_REASON_MAX, `Lý do tối đa ${CONDUCT_REASON_MAX} ký tự`);

export const conductQuerySchema = z.object({ semesterId: id });
export type ConductQuery = z.infer<typeof conductQuerySchema>;

export const saveConductSchema = z.object({
  semesterId: id,
  entries: z
    .array(
      z.object({
        studentId: id,
        level: z.enum(RESULT_LEVELS).nullable(), // null = bỏ đánh giá
        comment: z.string().trim().max(CONDUCT_COMMENT_MAX, `Nhận xét tối đa ${CONDUCT_COMMENT_MAX} ký tự`).nullable().optional(),
        absencesExcused: absences,
        absencesUnexcused: absences,
      }),
    )
    .min(1, 'Không có dòng nào để lưu')
    .max(100),
});
export type SaveConductInput = z.infer<typeof saveConductSchema>;

export const reopenConductSchema = z.object({
  semesterId: id,
  reason,
  days: z.number().int().min(1, 'Mở lại tối thiểu 1 ngày').max(30, 'Mở lại tối đa 30 ngày'),
});
export type ReopenConductInput = z.infer<typeof reopenConductSchema>;

// semesterId bỏ trống = cả năm học.
export const periodQuerySchema = z.object({ semesterId: id.optional() });

// Năm học đang xem (bước 35); bỏ trống = năm hiện hành.
export const yearQuerySchema = z.object({ schoolYearId: id.optional() });
export type YearQuery = z.infer<typeof yearQuerySchema>;
export type PeriodQuery = z.infer<typeof periodQuerySchema>;

export const summaryQuerySchema = z.object({
  schoolYearId: id.optional(),
  semesterId: id.optional(),
  gradeLevel: z.coerce.number().int().min(10).max(12).optional(),
});
export type SummaryQuery = z.infer<typeof summaryQuerySchema>;

export const finalizeSchema = z.object({
  semesterId: id.nullable(), // null = cả năm
  gradeLevel: z.number().int().min(10).max(12).optional(),
  classId: id.optional(), // chỉ một lớp
});
export type FinalizeInput = z.infer<typeof finalizeSchema>;

export const publishSchema = z.object({
  semesterId: id.nullable(),
  gradeLevel: z.number().int().min(10).max(12).optional(),
  classId: id.optional(),
});
export type PublishInput = z.infer<typeof publishSchema>;

// Kết quả sau hè: điểm kiểm tra lại từng môn (môn nhận xét: Đ/CĐ) và kết quả rèn luyện hè.
export const summerSchema = z.object({
  retest: z
    .array(z.object({ subjectId: id, value: z.union([z.string().trim().min(1).max(10), z.number()]) }))
    .max(20)
    .nullable(), // null = chưa có kết quả kiểm tra lại
  summer: z.enum(SCORE_VERDICTS).nullable(), // null = chưa có kết quả rèn luyện hè
  schoolYearId: id.optional(), // năm của bản tổng kết; bỏ trống = năm hiện hành, không có thì năm gần nhất (sau khi chuyển năm)
  reason: z.string().trim().max(CONDUCT_REASON_MAX).optional(),
});
export type SummerInput = z.infer<typeof summerSchema>;
