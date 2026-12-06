// Bước 55 – lịch nội dung mạng xã hội: dịp lễ (ngày do code tính ở occasions.ts/lunar.ts), dịp riêng của trường, nháp soạn
// sẵn trước 7 ngày và 1 ngày, hồ sơ trường cho AI, nhiều phương án chữ và ảnh thẻ.
import type { OccasionCategory, OccasionOccurrence, OccasionTone, SocialMotif } from './occasions.js';
import type { SocialCardFields, SocialCardTemplate, SocialChannel, SocialStatus } from './social.js';

export const SOCIAL_OCCASION_TITLE_MAX = 120;
export const SOCIAL_OCCASION_NOTE_MAX = 300;
export const SOCIAL_OCCASION_RANGE_MAX_DAYS = 400; // GET /social/occasions, tool list_occasions
export const SOCIAL_OCCASION_DRAFTS_PER_DAY = 3; // nháp AI soạn sẵn tối đa mỗi ngày (chạy nền)
export const SOCIAL_OCCASION_LEAD_DAYS = [7, 1] as const; // nhắc trước 7 ngày và 1 ngày
export const SOCIAL_OCCASION_DEFAULT_TIME = '07:00'; // giờ gợi ý đăng bài dịp (ngày của dịp)
export const SOCIAL_SUGGESTION_KEEP_DAYS = 180; // nháp đã dùng/bỏ qua/lỗi: xoá sau 180 ngày
export const SOCIAL_CARD_VARIANTS_MAX = 3;
export const SOCIAL_CARD_PREVIEW_PER_HOUR = 30;
export const SOCIAL_CARD_PREVIEW_SIZE = { width: 432, height: 540 } as const; // ảnh xem trước (JPEG, không lưu kho)

export const SCHOOL_PROFILE_LIMITS = { motto: 150, traditions: 600, achievements: 600, voice: 300 } as const;
export const SCHOOL_PROFILE_NOTE = 'AI chỉ dùng thông tin ở đây và trong bài; không nhập dữ liệu cá nhân (họ tên học sinh, số điện thoại…).';

export const SOCIAL_SUGGESTION_STAGES = ['D7', 'D1'] as const;
export type SocialSuggestionStage = (typeof SOCIAL_SUGGESTION_STAGES)[number];
export const SOCIAL_SUGGESTION_STAGE_NAMES: Record<SocialSuggestionStage, string> = { D7: 'Trước 7 ngày', D1: 'Trước 1 ngày' };
export const SOCIAL_SUGGESTION_STATUSES = ['READY', 'FAILED', 'USED', 'DISMISSED'] as const;
export type SocialSuggestionStatus = (typeof SOCIAL_SUGGESTION_STATUSES)[number];
export const SOCIAL_SUGGESTION_STATUS_NAMES: Record<SocialSuggestionStatus, string> = {
  READY: 'Nháp sẵn có',
  FAILED: 'Chưa soạn được nháp',
  USED: 'Đã dùng',
  DISMISSED: 'Bỏ qua năm nay',
};

// "Viết giúp bằng AI": variants = 3 phương án (ngắn/vừa/dài) cùng một lượt gọi AI; còn lại là sửa nhanh chữ hiện tại.
export const SOCIAL_AI_MODES = ['variants', 'shorter', 'formal', 'friendly', 'emoji_more', 'emoji_none'] as const;
export type SocialAiMode = (typeof SOCIAL_AI_MODES)[number];
export const SOCIAL_AI_MODE_NAMES: Record<SocialAiMode, string> = {
  variants: '3 phương án',
  shorter: 'Ngắn hơn',
  formal: 'Trang trọng hơn',
  friendly: 'Thân thiện hơn',
  emoji_more: 'Thêm emoji',
  emoji_none: 'Bỏ emoji',
};
export const SOCIAL_SOLEMN_EMOJI_ERROR = 'Dịp trang trọng không dùng emoji';
export const SOCIAL_VARIANT_LENGTHS = ['short', 'medium', 'long'] as const;
export type SocialVariantLength = (typeof SOCIAL_VARIANT_LENGTHS)[number];
export const SOCIAL_VARIANT_LENGTH_NAMES: Record<SocialVariantLength, string> = { short: 'Ngắn', medium: 'Vừa', long: 'Dài' };

// Một lần xảy ra của một dịp (dịp có sẵn theo khoá, hoặc dịp riêng theo id) – dùng khi soạn, chuẩn bị bài, bỏ qua.
export interface SocialOccasionRef {
  occasionKey?: string | null;
  customId?: string | null;
  occursOn: string; // YYYY-MM-DD
}

// Thông tin dịp gắn với bài/nháp (do code tính, AI không đoán).
export interface SocialOccasionInfoDto {
  key: string; // khoá có sẵn hoặc custom:<id>
  occasionKey: string | null;
  customId: string | null;
  name: string;
  date: string; // YYYY-MM-DD
  dateLabel: string; // dd/MM/yyyy
  lunarLabel: string | null;
  tone: OccasionTone;
  motif: SocialMotif;
}

// Đặc tả một ảnh thẻ (mẫu + hoạ tiết + chữ + ảnh thật). Code kiểm từng đặc tả; đặc tả hỏng bị bỏ và đếm.
export interface SocialCardSpec {
  template: SocialCardTemplate;
  motif: SocialMotif | null;
  fields: SocialCardFields;
  photoMediaId: string | null;
}

export interface SocialTextVariant {
  length: SocialVariantLength | null; // null với sửa nhanh
  facebookText: string | null;
  zaloTitle: string | null;
  zaloText: string | null;
}

// Kết quả "Viết giúp bằng AI" (không lưu, chỉ điền vào ô cho người sửa).
export interface SocialAiTextResultDto {
  mode: SocialAiMode;
  variants: SocialTextVariant[]; // 3 với variants, 1 với sửa nhanh
  template: SocialCardTemplate;
  cardFields: SocialCardFields;
  cards: SocialCardSpec[]; // ≤ 3 đặc tả ảnh hợp lệ (chỉ với variants)
  droppedCards: number;
  occasion: SocialOccasionInfoDto | null;
  photoNote: string | null; // nhắc ảnh có học sinh khi đặc tả dùng ảnh thật
}

export interface SocialCardPreviewDto {
  previews: { ok: boolean; image: string | null; error: string | null }[]; // image: data:image/jpeg;base64,… (không lưu kho)
}

// ── Lịch nội dung ──

export interface BuiltinOccasionStateDto {
  key: string;
  name: string;
  calendar: 'solar' | 'lunar' | 'relative';
  rule: string; // "20/11", "15/8 âm lịch", "Ngày trước mùng 1 Tết"
  category: OccasionCategory;
  tone: OccasionTone;
  motif: SocialMotif;
  defaultOn: boolean;
  enabled: boolean;
  note: string | null;
  nextDate: string | null;
}

export interface CustomOccasionDto {
  id: string;
  title: string;
  calendar: 'SOLAR' | 'LUNAR';
  month: number;
  day: number;
  year: number | null;
  tone: OccasionTone;
  motif: SocialMotif;
  note: string | null;
  enabled: boolean;
  createdByName: string;
  nextDate: string | null;
}

export interface SocialCalendarPostDto {
  id: string;
  title: string;
  publishAt: string | null;
  status: SocialStatus;
  channels: SocialChannel[];
  occasionKey: string | null; // khoá có sẵn hoặc custom:<id>
  occasionDate: string | null;
}

export interface SocialSuggestionDto {
  id: string;
  occasionKey: string; // khoá có sẵn hoặc custom:<id>
  occursOn: string;
  stage: SocialSuggestionStage;
  status: SocialSuggestionStatus;
  facebookText: string | null;
  zaloTitle: string | null;
  zaloText: string | null;
  cards: number;
  failReason: string | null;
  socialPostId: string | null;
}

export interface SocialCalendarDto {
  from: string;
  to: string;
  today: string;
  occasions: OccasionOccurrence[];
  posts: SocialCalendarPostDto[];
  suggestions: SocialSuggestionDto[];
  builtin: BuiltinOccasionStateDto[];
  custom: CustomOccasionDto[];
}

export interface SchoolProfileDto {
  foundedYear: number | null;
  motto: string | null;
  traditions: string | null;
  achievements: string | null;
  voice: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

export interface SocialPrepareResultDto {
  socialPostId: string;
  fromSuggestion: boolean; // dùng nháp soạn sẵn (true) hay AI viết ngay (false)
  droppedCards: number;
}
