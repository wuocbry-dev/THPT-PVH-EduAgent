import { z } from 'zod';

// Tải bản sao lưu: nhập lại mật khẩu của chính người thao tác.
export const downloadBackupSchema = z.object({
  password: z.string().min(1, 'Nhập mật khẩu của bạn để xác nhận').max(200),
});
export type DownloadBackupInput = z.infer<typeof downloadBackupSchema>;
