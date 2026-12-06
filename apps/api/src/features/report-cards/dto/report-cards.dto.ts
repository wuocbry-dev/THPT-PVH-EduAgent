import {
  REPORT_ABSENCE_MAX,
  REPORT_ACK_COMMENT_MAX,
  REPORT_COMMENT_MAX,
  REPORT_NOTE_MAX,
  REPORT_PERIOD_KINDS,
  REPORT_PERIOD_NAME_MAX,
  REPORT_RELATIONS,
  RESULT_LEVELS,
} from '@pvh/shared';
import { z } from 'zod';

const id = z.string().regex(/^[1-9][0-9]{0,18}$/, 'Mã không hợp lệ');
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày phải có dạng YYYY-MM-DD');
const text = (max: number, label: string) => z.string().trim().max(max, `${label} tối đa ${max} ký tự`);

export const periodListQuerySchema = z.object({ schoolYearId: id.optional() });
export type PeriodListQuery = z.infer<typeof periodListQuerySchema>;

export const createPeriodSchema = z.object({
  semesterId: id,
  name: text(REPORT_PERIOD_NAME_MAX, 'Tên đợt').min(1, 'Chưa nhập tên đợt'),
  kind: z.enum(REPORT_PERIOD_KINDS),
  fromDate: day,
  toDate: day,
  sendDeadline: z.iso.datetime({ offset: true, error: 'Hạn gửi không hợp lệ' }).nullish(),
  note: text(REPORT_NOTE_MAX, 'Ghi chú').nullish(),
});
export type CreatePeriodInput = z.infer<typeof createPeriodSchema>;

// Đợt đã có phiếu gửi chỉ sửa được tên, hạn gửi, ghi chú (kiểm ở service).
export const updatePeriodSchema = createPeriodSchema.omit({ semesterId: true, kind: true }).partial();
export type UpdatePeriodInput = z.infer<typeof updatePeriodSchema>;

export const saveEntriesSchema = z.object({
  entries: z
    .array(
      z.object({
        studentId: id,
        absencesExcused: z.number().int().min(0).max(REPORT_ABSENCE_MAX),
        absencesUnexcused: z.number().int().min(0).max(REPORT_ABSENCE_MAX),
        conductLevel: z.enum(RESULT_LEVELS).nullable(),
        comment: z.string().max(REPORT_COMMENT_MAX * 2).nullish(), // làm sạch rồi cắt ở service
      }),
    )
    .min(1, 'Chưa có dòng nào')
    .max(100),
});
export type SaveEntriesInput = z.infer<typeof saveEntriesSchema>;

export const sendSchema = z.object({ studentIds: z.array(id).max(100).optional() });
export type SendInput = z.infer<typeof sendSchema>;

export const myListQuerySchema = z.object({ schoolYearId: id.optional() });
export type MyListQuery = z.infer<typeof myListQuerySchema>;

export const ackSchema = z.object({
  relation: z.enum(REPORT_RELATIONS),
  comment: z.string().max(REPORT_ACK_COMMENT_MAX * 2).nullish(),
  version: z.number().int().min(1),
});
export type AckInput = z.infer<typeof ackSchema>;
