import { AGENT_DOCUMENTS_PER_CHAT } from '@pvh/shared';
import { z } from 'zod';

export const chatSchema = z.object({
  message: z.string().trim().min(1).max(4000),
  // Bước 39: tài liệu gửi kèm (đã tải lên kho riêng tư với mục đích AGENT_SOURCE).
  documentIds: z
    .array(z.string().regex(/^\d{1,18}$/, 'Mã tài liệu không hợp lệ'))
    .max(AGENT_DOCUMENTS_PER_CHAT, `Mỗi lượt gửi tối đa ${AGENT_DOCUMENTS_PER_CHAT} tài liệu`)
    .optional(),
});

export type ChatInput = z.infer<typeof chatSchema>;
