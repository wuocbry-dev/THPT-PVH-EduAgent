// Mạng xã hội (bước 54): Fanpage Facebook (Graph API) và Zalo OA (bán tự động). AI soạn → người có quyền duyệt một lần → đúng giờ
// hệ thống tự đăng. Ảnh do code vẽ theo mẫu của trường (không AI vẽ ảnh).

export const SOCIAL_CHANNELS = ['FACEBOOK', 'ZALO'] as const;
export type SocialChannel = (typeof SOCIAL_CHANNELS)[number];
export const SOCIAL_CHANNEL_NAMES: Record<SocialChannel, string> = { FACEBOOK: 'Facebook', ZALO: 'Zalo' };

export const SOCIAL_STATUSES = ['DRAFT', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'REMINDED', 'FAILED', 'SKIPPED', 'CANCELLED', 'REMOVED'] as const;
export type SocialStatus = (typeof SOCIAL_STATUSES)[number];
export const SOCIAL_STATUS_NAMES: Record<SocialStatus, string> = {
  DRAFT: 'Nháp',
  SCHEDULED: 'Đã hẹn',
  PUBLISHING: 'Đang đăng',
  PUBLISHED: 'Đã đăng',
  REMINDED: 'Chờ đăng tay',
  FAILED: 'Lỗi',
  SKIPPED: 'Bỏ qua',
  CANCELLED: 'Đã huỷ',
  REMOVED: 'Đã gỡ',
};

export const SOCIAL_SOURCE_KINDS = ['POST', 'EVENT', 'FREE'] as const;
export type SocialSourceKind = (typeof SOCIAL_SOURCE_KINDS)[number];

// ── Mẫu ảnh của trường (danh sách đóng) ──

export const SOCIAL_CARD_SIZE = { width: 1080, height: 1350 } as const; // 4:5
export const SOCIAL_CARD_FIELD_LIMITS = { badge: 24, headline: 70, subline: 120, bigNumber: 10, bigLabel: 40, source: 80, occasion: 60 } as const;
// dateLabel, lunarLabel: hệ thống điền (ngày của bài/sự kiện/dịp; nhãn âm lịch do lunar.ts tính), người dùng không gõ.
export type SocialCardField = keyof typeof SOCIAL_CARD_FIELD_LIMITS | 'dateLabel' | 'lunarLabel';
export const SOCIAL_LUNAR_LABEL_MAX = 40;

export const SOCIAL_CARD_TEMPLATES = ['news', 'notice', 'celebrate', 'admission', 'learning', 'occasion'] as const;
export type SocialCardTemplate = (typeof SOCIAL_CARD_TEMPLATES)[number];

export interface SocialCardTemplateInfo {
  name: string;
  description: string; // dùng khi nào
  fields: readonly SocialCardField[]; // ô chữ dùng được (headline luôn bắt buộc)
  photo: 'required' | 'optional' | 'none';
}

export const SOCIAL_CARD_TEMPLATE_INFO: Record<SocialCardTemplate, SocialCardTemplateInfo> = {
  news: {
    name: 'Tin tức',
    description: 'Tin hoạt động có ảnh thật: ảnh phủ phần trên, dải navy dưới chứa nhãn, tiêu đề, dòng phụ.',
    fields: ['badge', 'headline', 'subline', 'dateLabel'],
    photo: 'required',
  },
  notice: {
    name: 'Thông báo / Lịch',
    description: 'Thông báo, lịch, sự kiện sắp tới: nền giấy ô li + lề đỏ, ngày tháng rất lớn màu navy, nhãn, tiêu đề.',
    fields: ['badge', 'headline', 'subline', 'dateLabel'],
    photo: 'none',
  },
  celebrate: {
    name: 'Chúc mừng / Vinh danh',
    description: 'Chúc mừng, vinh danh, ngày lễ: nền chuyển xanh → navy, khung viền mảnh, tiêu đề lớn giữa, ảnh thật nhỏ (tuỳ chọn).',
    fields: ['badge', 'headline', 'subline'],
    photo: 'optional',
  },
  admission: {
    name: 'Tuyển sinh',
    description: 'Tuyển sinh, con số nổi bật: con số lớn + nhãn, nền xanh chủ đạo, tiêu đề.',
    fields: ['badge', 'headline', 'subline', 'bigNumber', 'bigLabel'],
    photo: 'none',
  },
  learning: {
    name: 'Góc học tập',
    description: 'Câu trích, câu hỏi, mẹo học tập: nền ô li, một câu lớn, nguồn.',
    fields: ['badge', 'headline', 'source'],
    photo: 'none',
  },
  occasion: {
    name: 'Mừng dịp lễ',
    description: 'Ngày lễ, ngày kỷ niệm: hoạ tiết lớn theo dịp, tên dịp, lời chúc ngắn, ngày dương (kèm âm lịch); có ảnh thật thì ảnh trong khung, hoạ tiết viền.',
    fields: ['occasion', 'headline', 'subline', 'dateLabel', 'lunarLabel'],
    photo: 'optional',
  },
};

export type SocialCardFields = Partial<Record<SocialCardField, string>> & { headline: string };

// ── Tài khoản (Quản trị kết nối) ──

export interface SocialAccountDto {
  channel: SocialChannel;
  name: string;
  status: 'ACTIVE' | 'NEEDS_RECONNECT';
  connectedAt: string;
  checkedAt: string | null;
  lastError: string | null;
}

export interface SocialAccountsDto {
  accounts: SocialAccountDto[];
  keyConfigured: boolean; // SOCIAL_TOKEN_KEY đã có
  canManage: boolean; // setting:manage
  zaloManual: boolean;
}

export interface SocialCardResultDto {
  mediaId: string;
  url: string;
  width: number;
  height: number;
}

// ── Bài mạng xã hội (soạn, hẹn, đăng) ──

export const SOCIAL_TEXT_MAX = 2000; // Facebook / nội dung Zalo
export const SOCIAL_FREE_TEXT_MAX = 1000; // bài tự do (không nguồn)
export const SOCIAL_ZALO_TITLE_MAX = 150;
export const SOCIAL_PHOTO_MAX = 3; // ảnh thật kèm ảnh thẻ
export const SOCIAL_HASHTAG_MAX = 5;
export const SOCIAL_MIN_LEAD_MINUTES = 5; // hẹn ít nhất 5 phút sau hiện tại (trừ "Đăng ngay")
export const SOCIAL_MAX_AHEAD_DAYS = 30;
export const SOCIAL_EDIT_LOCK_MINUTES = 2; // bài đã hẹn còn sửa được khi còn ≥ 2 phút
export const SOCIAL_WEB_WAIT_MINUTES = 10; // bài web hẹn cùng giờ: chờ tối đa 10 phút cho bài web đăng xong
export const SOCIAL_REMIND_EXPIRE_HOURS = 72; // Zalo chờ đăng tay quá 72 giờ → bỏ qua
export const SOCIAL_STUCK_MINUTES = 10; // PUBLISHING kẹt quá 10 phút → lỗi, không thử lại
export const SOCIAL_AI_PER_HOUR = 20;
// 409 khi bài web đã được chia sẻ trước đó: web hỏi lại rồi gửi kèm confirmReshare.
export const SOCIAL_RESHARE_CONFIRM = 'SOCIAL_RESHARE_CONFIRM';
export const SOCIAL_STUDENT_PHOTO_NOTE = 'Ảnh có học sinh phải là ảnh nhà trường được phép đăng công khai.';

export const SOCIAL_TABS = ['upcoming', 'published', 'attention', 'draft'] as const;
export type SocialTab = (typeof SOCIAL_TABS)[number];
export const SOCIAL_TAB_NAMES: Record<SocialTab, string> = { upcoming: 'Sắp đăng', published: 'Đã đăng', attention: 'Cần chú ý', draft: 'Nháp' };

export interface SocialSourceDto {
  kind: SocialSourceKind;
  id: string | null; // id bài/sự kiện (null với bài tự do hoặc nguồn đã bị xoá)
  title: string | null;
  date: string | null; // ISO: giờ đăng bài web / giờ bắt đầu sự kiện
  url: string | null; // liên kết công khai trên website
  status: string | null; // trạng thái bài web (PUBLISHED, SCHEDULED…)
}

export interface SocialTargetDto {
  channel: SocialChannel;
  mode: 'API' | 'MANUAL';
  title: string | null; // Zalo
  text: string;
  status: SocialStatus;
  attempts: number;
  externalUrl: string | null;
  publishedAt: string | null;
  lastError: string | null;
  doneByName: string | null;
}

export interface SocialPostDto {
  id: string;
  source: SocialSourceDto;
  template: SocialCardTemplate;
  cardFields: SocialCardFields;
  cardMotif: string | null; // bước 55: hoạ tiết của ảnh thẻ
  // Bước 55: dịp gắn với bài (tên, ngày, giọng do code tính); null = bài không gắn dịp.
  occasion: { key: string; occasionKey: string | null; customId: string | null; date: string; name: string; tone: 'celebrate' | 'solemn' } | null;
  cardMediaId: string | null;
  cardUrl: string | null;
  photos: { mediaId: string; url: string; width: number | null; height: number | null }[];
  publishAt: string | null;
  status: SocialStatus;
  createdByName: string;
  scheduledByName: string | null;
  scheduledAt: string | null;
  cancelReason: string | null;
  updatedAt: string;
  targets: SocialTargetDto[];
  canEdit: boolean;
  canSchedule: boolean;
  canCancel: boolean;
}

export interface SocialPostListDto {
  items: SocialPostDto[];
  total: number;
  page: number;
  pageSize: number;
}

// Trang soạn: thông tin nguồn, ảnh của bài nguồn (chọn làm ảnh thật), các lần đã chia sẻ bài này.
export interface SocialSourcePreviewDto {
  source: SocialSourceDto;
  photos: { mediaId: string; url: string; width: number | null; height: number | null }[];
  shares: { id: string; status: SocialStatus; publishAt: string | null; targets: { channel: SocialChannel; status: SocialStatus; externalUrl: string | null }[] }[];
  textMax: number;
}

// Kết quả "Viết giúp bằng AI": chỉ điền vào ô cho người sửa, không lưu.
export interface SocialAiDraftDto {
  facebookText: string | null;
  zaloTitle: string | null;
  zaloText: string | null;
  template: SocialCardTemplate;
  cardFields: SocialCardFields;
}
