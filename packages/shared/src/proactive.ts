// Agent chủ động (bước 38): bản tin sáng theo vai trò, tác vụ định kỳ do người dùng đặt, trực hệ thống cho ADMIN.

// Nguồn chạy của một lượt agent: người dùng nhắn, bản tin sáng, chẩn đoán cảnh báo, tác vụ định kỳ.
// followup (bước 39): lời nhắc việc do Trợ lý AI viết khi người giao bấm "Nhắc" trong bản tin tuần.
export const AGENT_RUN_SOURCES = ['chat', 'brief', 'ops', 'routine', 'followup'] as const;
export type AgentRunSource = (typeof AGENT_RUN_SOURCES)[number];
export const AGENT_RUN_SOURCE_NAMES: Record<AgentRunSource, string> = {
  chat: 'Trò chuyện',
  brief: 'Bản tin sáng',
  ops: 'Trực hệ thống',
  routine: 'Tác vụ định kỳ',
  followup: 'Đôn đốc việc',
};

// Kênh gửi: auto = Telegram nếu đã liên kết, không thì hộp thông báo web.
export const DELIVERY_CHANNELS = ['auto', 'telegram', 'web'] as const;
export type DeliveryChannel = (typeof DELIVERY_CHANNELS)[number];
export const DELIVERY_CHANNEL_NAMES: Record<DeliveryChannel, string> = {
  auto: 'Telegram nếu đã liên kết, không thì trên web',
  telegram: 'Telegram',
  web: 'Hộp thông báo trên web',
};

// ───────────── Bản tin sáng ─────────────

// Mẫu bản tin theo vai trò (một người nhiều vai trò: BGH > quản trị > giáo viên).
export const BRIEF_PROFILES = ['principal', 'admin', 'teacher'] as const;
export type BriefProfile = (typeof BRIEF_PROFILES)[number];
export const BRIEF_PROFILE_NAMES: Record<BriefProfile, string> = {
  principal: 'Ban giám hiệu',
  admin: 'Quản trị hệ thống',
  teacher: 'Giáo viên',
};
export const BRIEF_DEFAULT_TIME = '06:30';

export interface BriefPreferenceDto {
  // null: tài khoản không có bản tin (học sinh, hoặc vai trò chưa có mẫu bản tin).
  profile: BriefProfile | null;
  enabled: boolean;
  // true khi người dùng chưa tự chọn (đang theo mặc định của vai trò).
  isDefault: boolean;
  time: string; // HH:mm giờ Việt Nam
  channel: DeliveryChannel;
  telegramLinked: boolean;
  lastSentOn: string | null; // YYYY-MM-DD
}

export interface BriefSectionDto {
  key: string;
  title: string;
  items: string[];
}

export interface BriefPreviewDto {
  profile: BriefProfile | null;
  title: string;
  sections: BriefSectionDto[];
  // Bản gạch đầu dòng gửi khi không dùng Claude (agent tắt, hết hạn mức, lỗi).
  text: string;
}

// ───────────── Tác vụ định kỳ ─────────────

export const ROUTINE_FREQUENCIES = ['DAILY', 'WEEKLY'] as const;
export type RoutineFrequency = (typeof ROUTINE_FREQUENCIES)[number];
// Thứ trong tuần: 1 = Thứ Hai … 7 = Chủ nhật.
export const WEEKDAY_NAMES: Record<number, string> = {
  1: 'Thứ Hai',
  2: 'Thứ Ba',
  3: 'Thứ Tư',
  4: 'Thứ Năm',
  5: 'Thứ Sáu',
  6: 'Thứ Bảy',
  7: 'Chủ nhật',
};
export const ROUTINE_PROMPT_MAX = 500;
export const ROUTINE_TITLE_MAX = 120;
// Lỗi liên tiếp quá số này thì tác vụ tự tắt và báo chủ.
export const ROUTINE_MAX_FAILURES = 3;

export interface RoutineScheduleDto {
  frequency: RoutineFrequency;
  weekdays: number[]; // rỗng với DAILY
  time: string; // HH:mm
}

export interface RoutineDto {
  id: string;
  title: string;
  prompt: string;
  schedule: RoutineScheduleDto;
  scheduleText: string; // "Thứ Sáu hằng tuần lúc 16:00"
  channel: DeliveryChannel;
  enabled: boolean;
  lastRunAt: string | null;
  lastOk: boolean | null;
  failCount: number;
  disabledReason: string | null;
  createdAt: string;
}

export interface RoutineListDto {
  items: RoutineDto[];
  limit: number;
}

export interface RoutineRunResultDto {
  ok: boolean;
  // skipped: không chạy lượt này (agent tắt, hết hạn mức, chạm trần chi phí chạy tự động).
  skipped: boolean;
  message: string;
}
