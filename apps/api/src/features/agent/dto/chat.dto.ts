import { AGENT_DOCUMENTS_PER_CHAT, AGENT_FEEDBACK_RATINGS, AGENT_FEEDBACK_REASONS } from '@pvh/shared';
import { z } from 'zod';
import { staffPageSchema } from '../../study/dto/study.dto.js';

export const chatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  // Bước 39: tài liệu gửi kèm (đã tải lên kho riêng tư với mục đích AGENT_SOURCE).
  documentIds: z
    .array(z.string().regex(/^\d{1,18}$/, 'Mã tài liệu không hợp lệ'))
    .max(AGENT_DOCUMENTS_PER_CHAT, `Mỗi lượt gửi tối đa ${AGENT_DOCUMENTS_PER_CHAT} tài liệu`)
    .optional(),
  // Bước 42: lịch sử do khung chat gửi lên (lọc từng lượt ở service – dữ liệu không tin cậy) và trang đang xem (chỉ loại + id).
  history: z.array(z.unknown()).max(40).optional(),
  page: staffPageSchema.optional(),
});

export type ChatInput = z.infer<typeof chatSchema>;

// Bước 42: đánh giá 👍/👎 một lượt (không có nội dung).
export const feedbackSchema = z
  .object({
    runId: z.string().regex(/^\d{1,18}$/, 'Mã lượt không hợp lệ'),
    rating: z.enum(AGENT_FEEDBACK_RATINGS),
    reason: z.enum(AGENT_FEEDBACK_REASONS).optional(),
  })
  .strict();
export type FeedbackInput = z.infer<typeof feedbackSchema>;
