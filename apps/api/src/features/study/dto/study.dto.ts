import { ASSISTANT_PAGE_KINDS, PUBLIC_QUESTION_MAX, STUDY_PAGE_KINDS, STUDY_QUESTION_MAX } from '@pvh/shared';
import { z } from 'zod';

// Bước 42: ngữ cảnh trang – chỉ loại (danh sách đóng) + id chữ số; tiêu đề trang không bao giờ được gửi lên máy chủ.
export const staffPageSchema = z
  .object({ kind: z.enum(ASSISTANT_PAGE_KINDS), id: z.string().regex(/^\d{1,18}$/, 'Mã trang không hợp lệ').optional() })
  .strict();
const studyPageSchema = z
  .object({ kind: z.enum(STUDY_PAGE_KINDS as unknown as ['library_item']), id: z.string().regex(/^\d{1,18}$/, 'Mã trang không hợp lệ').optional() })
  .strict();

// Lịch sử do trình duyệt gửi lên: nhận mảng bất kỳ (tối đa 40 phần tử) rồi lọc từng lượt ở service (sanitizeHistory) – lượt
// sai cấu trúc bị bỏ chứ không làm hỏng cả câu hỏi.
const history = z.array(z.unknown()).max(40).optional();

export const studyAskSchema = z.object({
  message: z.string().trim().min(1, 'Em chưa nhập câu hỏi').max(STUDY_QUESTION_MAX, `Câu hỏi tối đa ${STUDY_QUESTION_MAX} ký tự`),
  history,
  page: studyPageSchema.optional(),
});
export type StudyAskInput = z.infer<typeof studyAskSchema>;

export const publicAskSchema = z.object({
  message: z.string().trim().min(1, 'Bạn chưa nhập câu hỏi').max(PUBLIC_QUESTION_MAX, `Câu hỏi tối đa ${PUBLIC_QUESTION_MAX} ký tự`),
  history,
});
export type PublicAskInput = z.infer<typeof publicAskSchema>;
