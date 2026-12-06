import { SOCIAL_CARD_FIELD_LIMITS, SOCIAL_CARD_TEMPLATES } from '@pvh/shared';
import { z } from 'zod';

const id = z.string().regex(/^[1-9][0-9]{0,18}$/, 'Mã không hợp lệ');
const password = z.string().min(1, 'Chưa nhập mật khẩu xác nhận').max(200);

// Kết nối Fanpage: Page ID (chỉ chữ số) + mã của người dùng hệ thống + nhập lại mật khẩu. Kiểm trong service SAU assertPermission.
export const connectFacebookSchema = z.object({
  pageId: z.string().trim().regex(/^\d{5,30}$/, 'Page ID chỉ gồm chữ số'),
  token: z.string().trim().min(20, 'Mã truy cập quá ngắn').max(1000, 'Mã truy cập quá dài'),
  confirmPassword: password,
});
export type ConnectFacebookInput = z.infer<typeof connectFacebookSchema>;

export const disconnectSchema = z.object({ confirmPassword: password });
export type DisconnectInput = z.infer<typeof disconnectSchema>;

const field = (max: number) => z.string().trim().max(max, `Tối đa ${max} ký tự`).optional();

export const cardSchema = z.object({
  template: z.enum(SOCIAL_CARD_TEMPLATES),
  fields: z.object({
    badge: field(SOCIAL_CARD_FIELD_LIMITS.badge),
    headline: z.string().trim().min(1, 'Chưa nhập tiêu đề ảnh').max(SOCIAL_CARD_FIELD_LIMITS.headline, `Tiêu đề ảnh tối đa ${SOCIAL_CARD_FIELD_LIMITS.headline} ký tự`),
    subline: field(SOCIAL_CARD_FIELD_LIMITS.subline),
    dateLabel: z.string().trim().regex(/^\d{2}\/\d{2}\/\d{4}$/, 'Ngày dạng dd/MM/yyyy').optional(),
    bigNumber: field(SOCIAL_CARD_FIELD_LIMITS.bigNumber),
    bigLabel: field(SOCIAL_CARD_FIELD_LIMITS.bigLabel),
    source: field(SOCIAL_CARD_FIELD_LIMITS.source),
  }),
  photoMediaId: id.nullish(),
  // Ảnh thuộc bài nguồn được dùng (như luật resolveForPost: tự tải, thuộc bài nguồn, hoặc mọi ảnh khi có post:approve).
  sourcePostId: id.nullish(),
});
export type CardInput = z.infer<typeof cardSchema>;
