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
export const SOCIAL_CARD_FIELD_LIMITS = { badge: 24, headline: 70, subline: 120, bigNumber: 10, bigLabel: 40, source: 80 } as const;
export type SocialCardField = keyof typeof SOCIAL_CARD_FIELD_LIMITS | 'dateLabel';

export const SOCIAL_CARD_TEMPLATES = ['news', 'notice', 'celebrate', 'admission', 'learning'] as const;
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
