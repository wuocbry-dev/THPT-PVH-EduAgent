import { POST_ATTACHMENT_NAME_MAX, POST_ATTACHMENTS_MAX, POST_STATUSES } from '@pvh/shared';
import { z } from 'zod';

// Dùng cho tool của AI Agent (chỉ tiêu đề, tóm tắt, nội dung).
export const createPostSchema = z.object({
  title: z.string().trim().min(5).max(255),
  summary: z.string().trim().max(500).optional(),
  content: z.string().trim().min(1),
});

export type CreatePostInput = z.infer<typeof createPostSchema>;

const mediaId = z.string().regex(/^\d{1,18}$/, 'Mã media không hợp lệ');

// Tệp đính kèm (PDF/DOCX/XLSX/PPTX đã tải lên): mã media + tên hiển thị (server làm sạch).
const attachments = z
  .array(z.object({ mediaId, name: z.string().trim().max(POST_ATTACHMENT_NAME_MAX * 2).nullish() }))
  .max(POST_ATTACHMENTS_MAX);
const thumbnailCaption = z.string().trim().max(300);

// Bước 30 – trường soạn bài dùng chung cho tool tạo và sửa bài của agent. Cú pháp khối nội dung nằm ở system prompt và
// mô tả tool (post-blocks-prompt.ts, sinh từ POST_BLOCKS).
const toolFields = {
  title: z.string().trim().min(5).max(255).describe('Tiêu đề bài viết'),
  summary: z.string().trim().max(500).optional().describe('Sapo: 1–3 câu tóm tắt, hiện in đậm dưới tiêu đề'),
  content: z
    .string()
    .trim()
    .min(1)
    .describe('Nội dung HTML theo đúng cú pháp các khối đã mô tả; ảnh/video/album đặt tại chỗ bằng data-media-id'),
  categoryId: z.string().regex(/^\d{1,18}$/, 'Mã chuyên mục không hợp lệ').optional().describe('id chuyên mục, lấy từ list_categories'),
  mediaIds: z
    .array(mediaId)
    .max(40)
    .optional()
    .describe('id các tệp người dùng gửi kèm. Ảnh/video chưa đặt trong content sẽ được nối cuối bài thành album; tệp PDF/Office thành tệp đính kèm'),
  thumbnailMediaId: mediaId.optional().describe('id ảnh làm ảnh đại diện (mặc định ảnh đầu tiên)'),
  thumbnailCaption: thumbnailCaption.optional().describe('Chú thích ảnh đại diện (tuỳ chọn)'),
  attachments: attachments
    .optional()
    .describe('Tệp đính kèm cuối bài (PDF, DOCX, XLSX, PPTX): [{ mediaId, name }], name là tên hiển thị'),
};

// Tool tạo bài (agent): media phải là của chính người dùng (hoặc mọi media nếu có quyền duyệt), đã hoàn tất kiểm tra.
export const newPostToolSchema = z.object(toolFields);

// Tool sửa bài nháp của chính mình: chỉ gửi trường cần đổi; content gửi thì thay toàn bộ nội dung.
export const updatePostToolSchema = z.object({
  postId: z.string().regex(/^\d{1,18}$/, 'Mã bài không hợp lệ').describe('id bài nháp, lấy từ list_posts hoặc kết quả tạo bài'),
  title: toolFields.title.optional(),
  summary: toolFields.summary,
  content: toolFields.content.optional().describe('Toàn bộ nội dung mới (lấy nội dung hiện tại bằng get_post_draft rồi sửa)'),
  categoryId: toolFields.categoryId,
  mediaIds: toolFields.mediaIds,
  thumbnailMediaId: toolFields.thumbnailMediaId,
  thumbnailCaption: toolFields.thumbnailCaption,
  attachments: attachments.optional().describe('Danh sách tệp đính kèm MỚI (thay toàn bộ danh sách cũ)'),
});

const id = z.string().regex(/^\d{1,18}$/, 'Mã không hợp lệ');
// Ảnh đại diện phải là ảnh đã tải lên qua /media (PostsService đối chiếu với bảng media), không nhận địa chỉ tùy ý.
const thumbnailUrl = z.string().trim().max(500);

// Dùng cho trang soạn bài trên web.
export const createPostFormSchema = createPostSchema.extend({
  summary: z.string().trim().max(500).nullish(),
  categoryId: id.nullish(),
  thumbnailUrl: thumbnailUrl.nullish(),
  thumbnailMediaId: mediaId.nullish(),
  thumbnailCaption: thumbnailCaption.nullish(),
  attachments: attachments.optional(),
});
export type CreatePostFormInput = z.infer<typeof createPostFormSchema>;

export const updatePostSchema = createPostFormSchema.partial().extend({
  // Bước 36: ghi chú cho phiên bản (vd. "Sửa lỗi chính tả").
  revisionNote: z.string().trim().max(300).nullish(),
});

// So sánh hai phiên bản: GET /posts/:id/revisions/compare?from=&to=
export const compareRevisionsQuerySchema = z.object({
  from: z.coerce.number().int().min(1),
  to: z.coerce.number().int().min(1),
});
export type CompareRevisionsQuery = z.infer<typeof compareRevisionsQuerySchema>;
export type UpdatePostInput = z.infer<typeof updatePostSchema>;

// publishAt là ISO string; bỏ trống khi duyệt = đăng ngay.
const publishAt = z.iso.datetime({ offset: true }).transform((v) => new Date(v));

export const listPostsQuerySchema = z.object({
  status: z.enum(POST_STATUSES).optional(),
  categoryId: id.optional(),
});
export type ListPostsQuery = z.infer<typeof listPostsQuerySchema>;

export const approvePostSchema = z.object({ publishAt: publishAt.optional() });
export type ApprovePostInput = z.infer<typeof approvePostSchema>;

export const reschedulePostSchema = z.object({ publishAt });
export type ReschedulePostInput = z.infer<typeof reschedulePostSchema>;

export const rejectPostSchema = z.object({
  reason: z.string().trim().min(1, 'Cần nhập lý do từ chối').max(1000),
});
export type RejectPostInput = z.infer<typeof rejectPostSchema>;
