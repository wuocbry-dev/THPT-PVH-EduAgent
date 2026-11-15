import { ANNOUNCEMENT_CONTENT_MAX, ANNOUNCEMENT_MAX_FILES, ANNOUNCEMENT_TITLE_MAX, AUDIENCES } from '@pvh/shared';
import { z } from 'zod';

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');

const fields = {
  title: z.string().trim().min(1, 'Chưa nhập tiêu đề').max(ANNOUNCEMENT_TITLE_MAX),
  content: z.string().trim().min(1, 'Chưa nhập nội dung').max(ANNOUNCEMENT_CONTENT_MAX, 'Nội dung quá dài'),
  audience: z.enum(AUDIENCES),
  gradeLevel: z.number().int().min(10).max(12).nullish(),
  classId: id.nullish(),
  pinned: z.boolean().optional(),
  // Bước 43: đánh dấu quan trọng (BGH mọi đối tượng; giáo viên lớp mình, giới hạn mỗi tuần – kiểm ở service).
  important: z.boolean().optional(),
  expiresAt: z.iso.datetime({ offset: true, error: 'Hạn hiển thị không hợp lệ' }).nullish(),
  // Bước 37: hẹn giờ gửi (bỏ trống = gửi ngay) và tệp/ảnh ở kho riêng tư.
  publishAt: z.iso.datetime({ offset: true, error: 'Giờ gửi không hợp lệ' }).nullish(),
  attachmentIds: z.array(id).max(ANNOUNCEMENT_MAX_FILES, `Tối đa ${ANNOUNCEMENT_MAX_FILES} tệp mỗi thông báo`).optional(),
};

export const createAnnouncementSchema = z.object(fields);
export type CreateAnnouncementInput = z.infer<typeof createAnnouncementSchema>;

// Sửa: mọi trường tuỳ chọn; trường không gửi thì giữ nguyên.
export const updateAnnouncementSchema = z.object(fields).partial();
export type UpdateAnnouncementInput = z.infer<typeof updateAnnouncementSchema>;

// Bước 43: xem trước "quan trọng" trong form gửi (còn bao nhiêu lượt, bao nhiêu người nhận email) theo đối tượng đang chọn.
export const importantPreviewSchema = z.object({ audience: fields.audience, gradeLevel: fields.gradeLevel, classId: fields.classId });
export type ImportantPreviewInput = z.infer<typeof importantPreviewSchema>;

// Đánh dấu đã đọc: theo từng mục, hoặc tất cả.
export const markReadSchema = z.object({
  announcementIds: z.array(id).max(200).optional(),
  notificationIds: z.array(id).max(200).optional(),
  all: z.boolean().optional(),
});
export type MarkReadInput = z.infer<typeof markReadSchema>;
