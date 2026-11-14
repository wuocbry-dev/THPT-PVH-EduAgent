// Bước 37 – tệp nghiệp vụ trong kho riêng tư (bài nộp của việc, tệp/ảnh của thông báo).
// Không có URL công khai: chỉ cấp URL đọc ký sẵn 5 phút sau khi kiểm tra người xem.
// AGENT_SOURCE (bước 39): tài liệu gửi cho Trợ lý AI để đọc chữ (viết bài từ tài liệu), tự xoá sau 7 ngày.
export const PRIVATE_FILE_PURPOSES = ['TASK_SUBMISSION', 'ANNOUNCEMENT', 'AGENT_SOURCE'] as const;
export type PrivateFilePurpose = (typeof PRIVATE_FILE_PURPOSES)[number];

export const PRIVATE_FILE_MAX_BYTES = 20 * 1024 * 1024;
export const PRIVATE_FILE_NAME_MAX = 200;
// Số lần xin tải lên mỗi giờ của một người (RateLimitService `private-upload`).
export const PRIVATE_UPLOADS_PER_HOUR = 60;

export interface PrivateFileDto {
  id: string;
  filename: string;
  mimeType: string;
  size: number;
}

// POST /api/private-files/presign
export interface PrivateUploadDto {
  id: string;
  uploadUrl: string;
  headers: Record<string, string>;
  expiresAt: string;
}

// URL đọc ký sẵn, hết hạn sau 5 phút. Không bao giờ ghi vào log, CSDL hay kết quả tool AI.
export interface PrivateFileUrlDto {
  url: string;
  expiresAt: string;
}
