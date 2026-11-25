import type { PostAttachmentDto, PostAttachmentInput } from './post-blocks.js';

// Khớp enum PostStatus trong ERD / prisma/schema.prisma.
export const POST_STATUSES = [
  'DRAFT',
  'PENDING_REVIEW',
  'REJECTED',
  'SCHEDULED',
  'PUBLISHED',
  'ARCHIVED',
] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export const POST_STATUS_NAMES: Record<PostStatus, string> = {
  DRAFT: 'Nháp',
  PENDING_REVIEW: 'Chờ duyệt',
  REJECTED: 'Bị từ chối',
  SCHEDULED: 'Đã lên lịch',
  PUBLISHED: 'Đã đăng',
  ARCHIVED: 'Đã gỡ / lưu trữ',
};

// Các thao tác trong vòng đời bài viết (sơ đồ trạng thái, hình 21).
export const POST_ACTIONS = [
  'edit',
  // Bước 36: người có post:edit:any sửa bài chờ duyệt / đã hẹn giờ / đã đăng, giữ nguyên trạng thái.
  'revise',
  'submit',
  'approve',
  'reject',
  'reschedule',
  'publish',
  'cancel_schedule',
  'unpublish',
  'restore',
  'delete',
] as const;
export type PostAction = (typeof POST_ACTIONS)[number];

// Nơi bài được tạo (hiện nhãn "Tạo qua Telegram" ở giao diện quản trị).
export const POST_SOURCES = ['WEB', 'TELEGRAM'] as const;
export type PostSource = (typeof POST_SOURCES)[number];

export interface PostDto {
  id: string;
  title: string;
  slug: string;
  summary: string | null;
  content: string;
  status: PostStatus;
  authorId: string;
  authorName: string;
  reviewerId: string | null;
  categoryId: string | null;
  categoryName: string | null;
  thumbnailUrl: string | null;
  // Chú thích ảnh đại diện (bước 30), hiện dưới ảnh ở trang xem bài.
  thumbnailCaption: string | null;
  rejectReason: string | null;
  source: PostSource;
  // Tệp đính kèm (PDF, Word, Excel, PowerPoint) theo thứ tự hiển thị cuối bài.
  attachments: PostAttachmentDto[];
  publishAt: string | null;
  publishedAt: string | null;
  // Lần sửa nội dung gần nhất sau khi bài đã đăng (bước 36).
  revisedAt: string | null;
  createdAt: string;
  // Thao tác người đang xem được phép làm với bài này (server tính theo quyền + trạng thái).
  actions: PostAction[];
}

// POST /api/posts. Ảnh/video trong `content` tham chiếu bằng data-media-id (server dựng URL); ảnh đại diện bằng
// thumbnailMediaId (thumbnailUrl chỉ còn để tương thích form cũ).
export interface CreatePostRequest {
  title: string;
  summary?: string | null;
  content: string;
  categoryId?: string | null;
  thumbnailUrl?: string | null;
  thumbnailMediaId?: string | null;
  thumbnailCaption?: string | null;
  attachments?: PostAttachmentInput[];
}

// PATCH /api/posts/:id. `revisionNote`: ghi chú cho phiên bản (vd. "Sửa lỗi chính tả").
export type UpdatePostRequest = Partial<CreatePostRequest> & { revisionNote?: string | null };

// ───────────────────────────── Phiên bản bài viết (bước 36) ─────────────────────────────

export interface PostRevisionDto {
  version: number;
  title: string;
  editorName: string;
  note: string | null;
  createdAt: string;
  current: boolean; // bản đang hiển thị
}

export type PostDiffKind = 'same' | 'added' | 'removed';

// So sánh hai phiên bản theo đoạn (khối nội dung). `text` là chữ thuần của đoạn (đã bỏ thẻ HTML).
export interface PostRevisionDiffDto {
  from: number;
  to: number;
  title: { from: string; to: string };
  summary: { from: string | null; to: string | null };
  thumbnailChanged: boolean;
  attachmentsChanged: boolean;
  blocks: { kind: PostDiffKind; text: string }[];
}

// ───────────────────────────── Chuyên mục (F13) ─────────────────────────────

export interface CategoryDto {
  id: string;
  parentId: string | null;
  name: string;
  slug: string;
  sortOrder: number;
}

export interface SaveCategoryRequest {
  name: string;
  parentId?: string | null;
  sortOrder?: number;
}

// ───────────────────────────── Media (F13) ─────────────────────────────

export const MEDIA_KINDS = ['IMAGE', 'VIDEO', 'DOCUMENT'] as const;
export type MediaKind = (typeof MEDIA_KINDS)[number];

export interface MediaDto {
  id: string;
  // URL công khai: đầy đủ (https://…) với driver r2; đường dẫn tương đối so với địa chỉ API (/media/files/<tên>)
  // với driver local.
  url: string;
  kind: MediaKind;
  mimeType: string;
  size: number;
  uploadedBy: string;
  // Bước 50: kích thước ảnh đọc từ tệp lúc tải lên (null: video/tệp, hoặc ảnh không đọc được).
  width: number | null;
  height: number | null;
}

// Yêu cầu xin URL tải lên (POST /media/presign).
export interface MediaPresignRequest {
  filename: string;
  mimeType: string;
  size: number;
}

// Trình duyệt PUT thẳng file tới uploadUrl kèm đúng `headers`, rồi gọi POST /media/:id/complete.
export interface MediaPresignDto {
  id: string;
  uploadUrl: string;
  headers: Record<string, string>;
  expiresAt: string;
}

export const MEDIA_IMAGE_MAX_BYTES = 10 * 1024 * 1024;
export const MEDIA_VIDEO_MAX_BYTES = 100 * 1024 * 1024;
export const MEDIA_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'] as const;
export const MEDIA_VIDEO_MIME_TYPES = ['video/mp4', 'video/webm'] as const;
// Bước 30: tệp đính kèm của bài (kho công khai như ảnh). Không nhận tệp có macro (.docm, .xlsm…), tệp chạy được, HTML/SVG.
// 20 MB khớp giới hạn tải file của bot Telegram.
export const MEDIA_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024;
export const MEDIA_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
] as const;
export const MEDIA_DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'pptx'] as const;
export const MEDIA_MIME_TYPES = [...MEDIA_IMAGE_MIME_TYPES, ...MEDIA_VIDEO_MIME_TYPES, ...MEDIA_DOCUMENT_MIME_TYPES] as const;

export function mediaKindOf(mimeType: string): MediaKind | null {
  if ((MEDIA_IMAGE_MIME_TYPES as readonly string[]).includes(mimeType)) return 'IMAGE';
  if ((MEDIA_VIDEO_MIME_TYPES as readonly string[]).includes(mimeType)) return 'VIDEO';
  if ((MEDIA_DOCUMENT_MIME_TYPES as readonly string[]).includes(mimeType)) return 'DOCUMENT';
  return null;
}

export function mediaMaxBytes(kind: MediaKind): number {
  return kind === 'IMAGE' ? MEDIA_IMAGE_MAX_BYTES : kind === 'VIDEO' ? MEDIA_VIDEO_MAX_BYTES : MEDIA_DOCUMENT_MAX_BYTES;
}

export const MEDIA_KIND_NAMES: Record<MediaKind, string> = { IMAGE: 'Ảnh', VIDEO: 'Video', DOCUMENT: 'Tệp' };

// Bot Telegram chỉ tải được file tối đa 20 MB (giới hạn của Bot API); lớn hơn thì phải đăng trên web.
export const TELEGRAM_MAX_FILE_BYTES = 20 * 1024 * 1024;
