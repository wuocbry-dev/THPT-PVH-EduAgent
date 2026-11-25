// Dữ liệu cho website công khai (F01–F07). Không chứa email/số điện thoại cá nhân.

export interface PublicPostSummaryDto {
  id: string;
  slug: string;
  title: string;
  // Tóm tắt do tác giả nhập, hoặc đoạn đầu của nội dung nếu để trống.
  excerpt: string;
  thumbnailUrl: string | null;
  // Bước 50: kích thước ảnh đại diện (tra theo khoá object của thumbnailUrl), null khi không tra được.
  thumbnailWidth: number | null;
  thumbnailHeight: number | null;
  categoryName: string | null;
  categorySlug: string | null;
  publishedAt: string;
  viewCount: number;
}

// Tệp đính kèm trên trang công khai: tải qua API (GET /public/posts/:slug/attachments/:id, Content-Disposition: attachment).
export interface PublicAttachmentDto {
  id: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface PublicPostDto extends PublicPostSummaryDto {
  // Sapo do tác giả nhập (null nếu để trống).
  summary: string | null;
  content: string;
  authorName: string;
  thumbnailCaption: string | null;
  // Bước 36: có sửa nội dung sau khi đăng thì hiện "Cập nhật lúc …".
  revisedAt: string | null;
  attachments: PublicAttachmentDto[];
  // Tối đa 5 bài đã đăng cùng chuyên mục, mới nhất, trừ bài này.
  related: PublicPostSummaryDto[];
}

export interface PublicPostListDto {
  items: PublicPostSummaryDto[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AdmissionStatDto {
  schoolYear: string;
  quota: number;
  benchmarkNv1: number | null;
  benchmarkNv2: number | null;
  benchmarkNv3: number | null;
  note: string | null;
}

// Chỉ các khóa trong PUBLIC_SETTING_KEYS mới được trả ra công khai.
export const PUBLIC_SETTING_KEYS = [
  'school.name',
  'school.address',
  'school.phone',
  'school.email',
  'school.map_url',
] as const;
export type PublicSettingKey = (typeof PUBLIC_SETTING_KEYS)[number];
// `site.hero_image_url`: URL ảnh banner trang chủ, API dựng từ khoá site.hero_media_id (không lộ mã media) và chỉ trả khi
// ảnh còn nằm trong một bài đã đăng.
// Bước 41: `site.assistant_enabled` = "true" khi ô "Hỏi nhà trường" đang bật (agent.enabled và agent.public_enabled); website ẩn
// ô hỏi đáp khi tắt. Chỉ là cờ hiển thị, API /public/ask vẫn tự chặn.
// Bước 49: các khoá banner/khối trang chủ (luôn có giá trị: đã lưu hoặc mặc định) và `site.hero_video_url` (chỉ khi video
// banner còn nằm trong bài đã đăng; không lộ mã media), kèm `site.hero_video_post` (slug bài chứa video).
export const PUBLIC_HOME_KEYS = [
  'site.hero_kind',
  'site.hero_layout',
  'site.hero_height',
  'site.hero_overlay',
  'site.hero_focus',
  'site.hero_zoom',
  'site.hero_badge',
  'site.hero_tagline',
  'site.home_sections',
] as const;
export type PublicHomeKey = (typeof PUBLIC_HOME_KEYS)[number];
export type PublicSettingsDto = Partial<
  Record<PublicSettingKey | PublicHomeKey | 'site.hero_image_url' | 'site.hero_video_url' | 'site.hero_video_post' | 'site.assistant_enabled', string>
>;

export interface GalleryItemDto {
  // Mã media (string): trang Cấu hình dùng để chọn ảnh banner trang chủ.
  mediaId: string;
  // URL đầy đủ (driver r2) hoặc đường dẫn tương đối so với địa chỉ API, vd. /media/files/<tên>.png (driver local)
  url: string;
  kind: 'IMAGE' | 'VIDEO';
  postSlug: string;
  postTitle: string;
  // Bước 49: dung lượng (byte), để ô chọn video banner báo video quá nặng.
  size: number;
  // Bước 50: kích thước ảnh (null với video hoặc ảnh chưa đọc được kích thước).
  width: number | null;
  height: number | null;
}

// Bước 49 – ảnh/video quản trị tải lên riêng cho banner (GET /api/settings/media), không nằm trong bài viết.
export interface SiteMediaDto {
  mediaId: string;
  url: string;
  kind: 'IMAGE' | 'VIDEO';
  size: number;
  createdAt: string;
  // Đang được chọn làm ảnh/video banner (không xoá được).
  inUse: boolean;
}

// ───────────────────────────── Liên hệ (F07) ─────────────────────────────

// Bước 37: khớp enum ContactStatus. SPAM: lọc tự động (quá nhiều liên kết) hoặc người xử lý đánh dấu.
export const CONTACT_STATUSES = ['NEW', 'IN_PROGRESS', 'REPLIED', 'CLOSED', 'SPAM'] as const;
export type ContactStatus = (typeof CONTACT_STATUSES)[number];

export const CONTACT_STATUS_NAMES: Record<ContactStatus, string> = {
  NEW: 'Mới',
  IN_PROGRESS: 'Đang xử lý',
  REPLIED: 'Đã trả lời',
  CLOSED: 'Đã đóng',
  SPAM: 'Thư rác',
};

// Chống spam (không dùng CAPTCHA bên thứ ba): ô ẩn, thời gian điền form tối thiểu (token có ký), giới hạn theo IP và
// theo email, nội dung quá nhiều liên kết thì lưu là SPAM.
export const CONTACT_MIN_FILL_SEC = 3;
export const CONTACT_TOKEN_TTL_SEC = 2 * 60 * 60;
export const CONTACTS_PER_HOUR = 5;
export const CONTACT_MAX_LINKS = 3;
export const CONTACT_REPLY_MAX = 5000;

// GET /api/contacts/form-token (công khai): token ký kèm thời điểm mở form.
export interface ContactFormTokenDto {
  token: string;
}

export interface ContactReplyDto {
  id: string;
  channel: 'EMAIL' | 'PHONE';
  body: string;
  authorName: string;
  sentOk: boolean | null; // EMAIL: gửi được không; PHONE: null
  error: string | null;
  createdAt: string;
}

// POST /api/contacts (công khai)
export interface CreateContactRequest {
  fullName: string;
  email?: string | null;
  phone?: string | null;
  subject: string;
  message: string;
  // Ô ẩn chống bot: người thật không điền.
  website?: string;
  // Token lấy từ GET /contacts/form-token lúc mở form (thiếu, sai hoặc gửi quá nhanh: coi như bot).
  formToken?: string;
}

// GET /api/contacts (quản trị)
export interface ContactDto {
  id: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  subject: string;
  message: string;
  status: ContactStatus;
  createdAt: string;
  replies: ContactReplyDto[];
}
