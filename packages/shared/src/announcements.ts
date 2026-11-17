// Thông báo theo đối tượng và hộp thông báo trong cổng (bước 20).
import type { PrivateFileDto } from './files.js';

// Đối tượng của thông báo/sự kiện: toàn trường, một khối, một lớp, hoặc chỉ nhân sự (học sinh không thấy).
export const AUDIENCES = ['SCHOOL', 'GRADE', 'CLASS', 'TEACHERS'] as const;
export type Audience = (typeof AUDIENCES)[number];
export const AUDIENCE_NAMES: Record<Audience, string> = {
  SCHOOL: 'Toàn trường',
  GRADE: 'Một khối',
  CLASS: 'Một lớp',
  TEACHERS: 'Chỉ giáo viên, nhân sự',
};

export function audienceLabel(audience: Audience, gradeLevel: number | null, className: string | null): string {
  if (audience === 'GRADE') return `Khối ${gradeLevel ?? ''}`.trim();
  if (audience === 'CLASS') return `Lớp ${className ?? ''}`.trim();
  return AUDIENCE_NAMES[audience];
}

export const ANNOUNCEMENT_TITLE_MAX = 200;
export const ANNOUNCEMENT_CONTENT_MAX = 20_000;
// Số thông báo một người được gửi trong một giờ.
export const ANNOUNCEMENTS_PER_HOUR = 20;
// Bước 37: người gửi sửa được trong 24 giờ sau khi gửi (BGH – announcement:manage – sửa lúc nào cũng được);
// hẹn giờ gửi tối đa 60 ngày tới; tối đa 10 tệp/ảnh mỗi thông báo (kho riêng tư).
export const ANNOUNCEMENT_EDIT_HOURS = 24;
export const ANNOUNCEMENT_SCHEDULE_MAX_DAYS = 60;
export const ANNOUNCEMENT_MAX_FILES = 10;

export const ANNOUNCEMENT_STATES = ['SCHEDULED', 'SENT', 'CANCELLED'] as const;
export type AnnouncementState = (typeof ANNOUNCEMENT_STATES)[number];
export const ANNOUNCEMENT_STATE_NAMES: Record<AnnouncementState, string> = {
  SCHEDULED: 'Đã hẹn giờ',
  SENT: 'Đã gửi',
  CANCELLED: 'Đã huỷ hẹn',
};

export interface AnnouncementDto {
  id: string;
  title: string;
  content: string; // HTML đã làm sạch
  audience: Audience;
  gradeLevel: number | null;
  classId: string | null;
  className: string | null;
  audienceLabel: string;
  pinned: boolean;
  expiresAt: string | null;
  createdAt: string;
  createdById: string;
  createdByName: string;
  readCount: number; // số người đã đọc (chỉ có ý nghĩa với người gửi)
  // Bước 37
  publishAt: string; // giờ gửi (hẹn giờ) hoặc lúc gửi
  state: AnnouncementState;
  editedAt: string | null; // sửa sau khi đã gửi
  revisionCount: number;
  attachments: PrivateFileDto[];
  // Bước 43: đánh dấu quan trọng (gửi thêm email; người đã liên kết Telegram nhận thêm tin Telegram).
  important: boolean;
  canEdit: boolean; // người xem còn sửa được (người gửi trong 24 giờ, hoặc BGH)
}

export interface AnnouncementRevisionDto {
  id: string;
  title: string;
  content: string; // nội dung TRƯỚC lần sửa
  editorName: string;
  createdAt: string; // lúc sửa
}

// Một mục trong hộp thông báo: thông báo do người gửi soạn, hoặc thông báo hệ thống tự sinh (bảng notifications:
// thời khoá biểu đổi, có điểm mới — không kèm giá trị điểm, nhắc việc…).
export interface InboxItemDto {
  kind: 'ANNOUNCEMENT' | 'NOTIFICATION';
  id: string;
  title: string;
  body: string; // ANNOUNCEMENT: HTML đã làm sạch; NOTIFICATION: văn bản thường
  createdAt: string;
  read: boolean;
  pinned: boolean;
  audienceLabel: string | null;
  senderName: string | null;
  // Bước 37: chỉ có với thông báo (ANNOUNCEMENT).
  editedAt: string | null;
  attachments: PrivateFileDto[];
  // Bước 43: thông báo quan trọng (nhãn "Quan trọng", chưa đọc thì nổi lên đầu).
  important: boolean;
  // Bước 45: thông báo hệ thống có loại tin → đường dẫn trang trong cổng của người nhận ("Mở trang"); còn lại null.
  link: string | null;
}

export interface InboxDto {
  items: InboxItemDto[];
  unread: number;
}

// Các đối tượng người dùng được gửi thông báo (hoặc đặt cho sự kiện).
export interface AudienceTargetsDto {
  manageAll: boolean; // BGH: mọi đối tượng; giáo viên: chỉ các lớp mình dạy/chủ nhiệm
  grades: number[];
  classes: { id: string; name: string; gradeLevel: number; homeroom: boolean }[];
}

export interface CreateAnnouncementRequest {
  title: string;
  content: string;
  audience: Audience;
  gradeLevel?: number | null;
  classId?: string | null;
  pinned?: boolean;
  expiresAt?: string | null;
  // Bước 37: hẹn giờ gửi (ISO, tương lai); bỏ trống = gửi ngay. Tệp/ảnh đã tải lên kho riêng tư (mục ANNOUNCEMENT).
  publishAt?: string | null;
  attachmentIds?: string[];
  // Bước 43: đánh dấu quan trọng (BGH mọi đối tượng; giáo viên lớp mình, có giới hạn mỗi tuần).
  important?: boolean;
}

// Bước 43: số lần đánh dấu quan trọng còn lại trong 7 ngày (null = không giới hạn – BGH) và số người sẽ nhận email.
export interface ImportantQuotaDto {
  unlimited: boolean;
  limit: number;
  remaining: number;
}

// PATCH /announcements/:id: đối tượng chỉ đổi được khi chưa tới giờ gửi.
export type UpdateAnnouncementRequest = Partial<CreateAnnouncementRequest>;
