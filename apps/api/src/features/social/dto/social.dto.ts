import { OCCASION_TONES, SOCIAL_AI_MODES, SOCIAL_CARD_FIELD_LIMITS, SOCIAL_CARD_TEMPLATES, SOCIAL_LUNAR_LABEL_MAX, SOCIAL_MOTIFS, SOCIAL_TEXT_MAX } from '@pvh/shared';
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
    occasion: field(SOCIAL_CARD_FIELD_LIMITS.occasion),
    lunarLabel: field(SOCIAL_LUNAR_LABEL_MAX),
  }),
  // Bước 55: hoạ tiết theo dịp (mẫu occasion; mẫu notice vẽ nhỏ ở góc) và giọng của dịp (solemn → biến thể trang nhã).
  motif: z.enum(SOCIAL_MOTIFS).nullish(),
  tone: z.enum(OCCASION_TONES).nullish(),
  photoMediaId: id.nullish(),
  // Ảnh thuộc bài nguồn được dùng (như luật resolveForPost: tự tải, thuộc bài nguồn, hoặc mọi ảnh khi có post:approve).
  sourcePostId: id.nullish(),
});
export type CardInput = z.infer<typeof cardSchema>;

// ── Bài mạng xã hội ──

const channels = z
  .array(z.enum(['FACEBOOK', 'ZALO']))
  .min(1, 'Chọn ít nhất một kênh')
  .max(2)
  .refine((v) => new Set(v).size === v.length, 'Kênh bị trùng');
const rawText = z.string().max(6000, 'Nội dung quá dài');

export const socialSourceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('POST'), postId: id }),
  z.object({ kind: z.literal('EVENT'), eventId: id }),
  z.object({ kind: z.literal('FREE') }),
]);

// Bước 55: một lần xảy ra của một dịp (dịp có sẵn theo khoá hoặc dịp riêng theo id) + ngày; service kiểm ngày khớp dịp.
export const occasionLinkSchema = z
  .object({
    occasionKey: z.string().trim().min(1).max(40).nullish(),
    customId: id.nullish(),
    occursOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày dạng YYYY-MM-DD'),
  })
  .refine((v) => !!v.occasionKey !== !!v.customId, 'Chọn đúng một dịp (dịp có sẵn hoặc dịp riêng của trường)');

const socialFields = {
  channels,
  facebookText: rawText.nullish(),
  zaloTitle: z.string().max(400).nullish(),
  zaloText: rawText.nullish(),
  template: z.enum(SOCIAL_CARD_TEMPLATES),
  cardFields: cardSchema.shape.fields,
  cardMediaId: id.nullish(),
  photoMediaIds: z.array(id).max(3, 'Tối đa 3 ảnh thật').default([]),
  cardMotif: z.enum(SOCIAL_MOTIFS).nullish(),
  occasion: occasionLinkSchema.nullish(),
};

export const createSocialPostSchema = z.object({ source: socialSourceSchema, ...socialFields });
export type CreateSocialPostInput = z.infer<typeof createSocialPostSchema>;

export const updateSocialPostSchema = z.object(socialFields).partial();
export type UpdateSocialPostInput = z.infer<typeof updateSocialPostSchema>;

export const scheduleSocialPostSchema = z
  .object({
    publishAt: z.iso.datetime({ offset: true, error: 'Giờ đăng không hợp lệ' }).optional(),
    now: z.boolean().optional(),
    confirmReshare: z.boolean().optional(),
  })
  .refine((v) => v.now || v.publishAt, 'Chọn giờ đăng hoặc "Đăng ngay"');
export type ScheduleSocialPostInput = z.infer<typeof scheduleSocialPostSchema>;

export const cancelSocialPostSchema = z.object({ reason: z.string().trim().max(300).nullish() });
export type CancelSocialPostInput = z.infer<typeof cancelSocialPostSchema>;

export const zaloDoneSchema = z.object({ url: z.string().trim().max(300).nullish() });
export type ZaloDoneInput = z.infer<typeof zaloDoneSchema>;

export const socialSourceQuerySchema = z.object({
  kind: z.enum(['POST', 'EVENT', 'FREE']),
  id: id.optional(),
});

export const socialListSchema = z.object({
  tab: z.enum(['upcoming', 'published', 'attention', 'draft']).default('upcoming'),
  channel: z.enum(['FACEBOOK', 'ZALO']).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
});
export type SocialListQuery = z.infer<typeof socialListSchema>;

export const socialAiTextSchema = z
  .object({
    source: socialSourceSchema,
    channels,
    hint: z.string().trim().max(500).nullish(), // gợi ý ngắn của người soạn (vd. "nhấn mạnh giờ tập trung")
    // Bước 55: variants = 3 phương án; còn lại sửa nhanh `currentText` (chữ hiện tại là DỮ LIỆU, không phải chỉ dẫn).
    mode: z.enum(SOCIAL_AI_MODES).default('variants'),
    currentText: z
      .object({ facebookText: z.string().max(SOCIAL_TEXT_MAX + 500).nullish(), zaloTitle: z.string().max(400).nullish(), zaloText: z.string().max(SOCIAL_TEXT_MAX + 500).nullish() })
      .nullish(),
    occasion: occasionLinkSchema.nullish(),
    photoMediaIds: z.array(id).max(12).optional(), // ảnh tự tải lên ở trang soạn (ngoài ảnh của bài nguồn) để AI chọn
  })
  .refine((v) => v.mode === 'variants' || !!(v.currentText?.facebookText?.trim() || v.currentText?.zaloText?.trim()), 'Chưa có chữ để sửa nhanh');
export type SocialAiTextInput = z.infer<typeof socialAiTextSchema>;
