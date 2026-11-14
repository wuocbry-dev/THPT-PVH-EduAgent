import { PRIVATE_FILE_MAX_BYTES, PRIVATE_FILE_NAME_MAX, PRIVATE_FILE_PURPOSES } from '@pvh/shared';
import { z } from 'zod';

export const presignPrivateSchema = z.object({
  purpose: z.enum(PRIVATE_FILE_PURPOSES),
  filename: z.string().trim().min(1, 'Thiếu tên tệp').max(PRIVATE_FILE_NAME_MAX),
  mimeType: z.string().trim().min(1).max(120),
  size: z
    .number()
    .int()
    .min(1, 'Tệp rỗng')
    .max(PRIVATE_FILE_MAX_BYTES, `Tệp quá lớn (tối đa ${PRIVATE_FILE_MAX_BYTES / 1024 / 1024} MB)`),
});
export type PresignPrivateInput = z.infer<typeof presignPrivateSchema>;
