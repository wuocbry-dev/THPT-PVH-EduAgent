// Trung tâm giám sát hệ thống (bước 26): kiểm tra sức khoẻ định kỳ, nhật ký lỗi, cảnh báo, bảo vệ tài khoản.
import type { QueueStatusDto } from './admin.js';
import type { LibraryScoutStatsDto } from './library-scout.js';
import type { AgentUserGroup } from './proactive.js';

export const MONITOR_SERVICES = ['database', 'redis', 'queue', 'r2_public', 'r2_private', 'telegram', 'claude', 'backup', 'mail', 'facebook'] as const;
export type MonitorService = (typeof MONITOR_SERVICES)[number];

export const MONITOR_SERVICE_NAMES: Record<MonitorService, string> = {
  database: 'Cơ sở dữ liệu (PostgreSQL)',
  redis: 'Redis',
  queue: 'Hàng đợi (BullMQ)',
  r2_public: 'Kho ảnh/video (công khai)',
  r2_private: 'Kho tài liệu (riêng tư)',
  telegram: 'Bot Telegram',
  claude: 'Claude API (chỉ kiểm cấu hình)',
  backup: 'Sao lưu cơ sở dữ liệu',
  mail: 'Máy chủ gửi email (SMTP)',
  facebook: 'Fanpage Facebook (trạng thái kết nối)',
};

// OFF = dịch vụ không dùng/chưa cấu hình (vd. bot Telegram tắt): không báo động.
export const HEALTH_STATUSES = ['OK', 'DEGRADED', 'DOWN', 'OFF'] as const;
export type HealthStatus = (typeof HEALTH_STATUSES)[number];
export const HEALTH_STATUS_NAMES: Record<HealthStatus, string> = {
  OK: 'Bình thường',
  DEGRADED: 'Chậm',
  DOWN: 'Ngừng',
  OFF: 'Không dùng',
};

export const MONITOR_INTERVAL_SEC = 60;
export const HEALTH_RETENTION_DAYS = 7;
export const ERROR_RETENTION_DAYS = 30;
// Kiểm tra mất lâu hơn mức này thì coi là "chậm".
export const HEALTH_DEGRADED_MS = 2000;
export const HEALTH_TIMEOUT_MS = 8000;
// Đo dung lượng R2 (liệt kê object) mỗi giờ.
export const STORAGE_USAGE_EVERY_SEC = 60 * 60;
// Cửa sổ đếm lỗi 5xx và đăng nhập sai.
export const ERROR_SPIKE_WINDOW_SEC = 5 * 60;
export const LOGIN_FAILURE_WINDOW_SEC = 15 * 60;
// Đăng nhập BGH/ADMIN từ IP hoặc trình duyệt chưa thấy trong ngần này ngày thì báo.
export const NEW_LOGIN_LOOKBACK_DAYS = 90;
// Tối đa số tin cảnh báo mỗi giờ (chống spam); vượt thì chỉ ghi vào trang Giám sát.
export const ALERT_MESSAGES_PER_HOUR = 30;
export const BULK_USER_ACTION_MAX = 200;

export interface HealthSnapshotDto {
  service: MonitorService;
  name: string;
  status: HealthStatus;
  latencyMs: number | null;
  message: string | null;
  checkedAt: string | null;
}

export interface HealthHourDto {
  hour: string; // ISO, đầu giờ
  avgMs: number | null;
  down: number; // số lần DOWN trong giờ
}

export const ALERT_KINDS = [
  'service_down',
  'error_spike',
  'job_failures',
  'storage',
  'login_failures',
  'new_login',
  'privileged_account',
  'role_change',
  'agent_abuse',
  'agent_quota',
  'agent_switch',
  'backup',
  // Bước 43: email thông báo chạm trần ngày / tỉ lệ lỗi cao.
  'mail_quota',
  'mail_failing',
  // Bước 54: mã truy cập Fanpage hỏng/hết hạn (cần Quản trị kết nối lại).
  'social_token',
] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];
export const ALERT_KIND_NAMES: Record<AlertKind, string> = {
  service_down: 'Dịch vụ ngừng',
  error_spike: 'Lỗi tăng đột biến',
  job_failures: 'Job thất bại liên tiếp',
  storage: 'Kho R2 sắp đầy',
  login_failures: 'Sai mật khẩu nhiều lần',
  new_login: 'Đăng nhập từ nơi lạ',
  privileged_account: 'Tài khoản quản trị/BGH mới',
  role_change: 'Đổi vai trò hoặc quyền',
  agent_abuse: 'Nghi lạm dụng Trợ lý AI',
  agent_quota: 'Trợ lý AI chạm hạn mức',
  agent_switch: 'Đổi công tắc Trợ lý AI',
  backup: 'Sao lưu cơ sở dữ liệu',
  mail_quota: 'Email chạm trần gửi trong ngày',
  mail_failing: 'Email gửi lỗi nhiều',
  social_token: 'Fanpage cần kết nối lại',
};

export interface SystemAlertDto {
  id: string;
  kind: AlertKind;
  title: string;
  detail: string | null;
  openedAt: string;
  resolvedAt: string | null;
  // Bước 38: chẩn đoán và gợi ý xử lý do Trợ lý AI viết (chỉ với loại cảnh báo được chẩn đoán).
  diagnosable: boolean;
  diagnosis: string | null;
  diagnosedAt: string | null;
}

// Loại cảnh báo mà Trợ lý AI trực hệ thống viết chẩn đoán cho ADMIN (bước 38).
export const DIAGNOSABLE_ALERT_KINDS = ['service_down', 'error_spike', 'job_failures', 'backup', 'storage'] as const satisfies readonly AlertKind[];
export const isDiagnosableAlert = (kind: string) => (DIAGNOSABLE_ALERT_KINDS as readonly string[]).includes(kind);

export interface SystemErrorDto {
  id: string;
  source: 'HTTP' | 'JOB';
  route: string;
  statusCode: number | null;
  message: string;
  count: number;
  firstSeenAt: string;
  lastSeenAt: string;
  resolvedAt: string | null;
}

export interface StorageUsageDto {
  measuredAt: string;
  driver: 'local' | 'r2';
  publicBytes: number;
  privateBytes: number;
  totalBytes: number;
  quotaBytes: number;
  percent: number;
}

export interface MonitoringOverviewDto {
  services: HealthSnapshotDto[];
  latency24h: { service: MonitorService; hours: HealthHourDto[] }[];
  errorsByHour: { hour: string; count: number }[];
  topErrors: SystemErrorDto[];
  queue: QueueStatusDto;
  storage: StorageUsageDto | null;
  failedLogins24h: number;
  blockedCount: number;
  openAlerts: SystemAlertDto[];
  system: { uptimeSec: number; memoryMb: number; node: string };
  monitoringEnabled: boolean;
  alertsEnabled: boolean;
}

export interface FailedJobDto {
  queue: string;
  id: string;
  name: string;
  reason: string;
  attemptsMade: number;
  failedAt: string | null;
}

export interface BlockedEntryDto {
  limit: 'login' | 'login-ip' | 'activate-ip' | 'activate-id';
  label: string;
  id: string; // IP, "IP|tên đăng nhập" hoặc mã đăng nhập
  count: number;
  retryAfterSec: number;
}

export interface FailedLoginDto {
  identifier: string;
  count: number;
  ips: string[];
  lastAt: string;
}

export interface SecurityOverviewDto {
  failedLogins: FailedLoginDto[];
  blocked: BlockedEntryDto[];
  alerts: SystemAlertDto[];
}

export interface UserSessionDto {
  id: string;
  createdAt: string;
  expiresAt: string;
  ip: string | null;
  userAgent: string | null;
}

export const BULK_USER_ACTIONS = ['lock', 'logout'] as const;
export type BulkUserAction = (typeof BULK_USER_ACTIONS)[number];

export interface BulkUserActionInput {
  action: BulkUserAction;
  userIds: string[];
  password: string; // mật khẩu hiện tại của người thao tác
}

export interface BulkUserActionResultDto {
  done: number;
  skipped: { userId: string; reason: string }[];
  // Bước 52: khoá hàng loạt vẫn khoá ngay; lớp có chủ nhiệm vừa bị khoá (không còn chủ nhiệm hoạt động) để gán người mới.
  affectedClasses: { classId: string; className: string; teacherName: string }[];
}

// ───────────── Giám sát AI Agent (bước 27) ─────────────
// Chỉ số lượng và tên tool: không bao giờ có nội dung lệnh, câu trả lời hay kết quả tool.

export const AGENT_SWITCH_KEYS = ['agent.enabled', 'agent.sensitive_tools', 'telegram.bot_enabled', 'agent.students_enabled', 'agent.public_enabled', 'library.scout_enabled'] as const;
export type AgentSwitchKey = (typeof AGENT_SWITCH_KEYS)[number];
// Đủ ngần này lần bị từ chối vì thiếu quyền trong 1 giờ / tin nghi tiêm lệnh trong 1 ngày thì báo ADMIN.
export const AGENT_DENIED_ALERT = 5;
export const AGENT_INJECTION_ALERT = 3;
export const AGENT_STATS_MAX_DAYS = 60;

export interface AgentDayStatDto {
  day: string; // YYYY-MM-DD, giờ Việt Nam
  web: number;
  telegram: number;
  errors: number;
  flagged: number;
  costUsd: number;
  // Bước 47: lượt gọi tool bị từ chối vì thiếu quyền trong ngày (giảm sau khi lọc tool theo quyền).
  denied: number;
}

export interface AgentToolStatDto {
  tool: string;
  calls: number;
  errors: number;
  denied: number;
  // Bước 38: thời gian chạy trung bình của tool (ms), null khi chưa có số đo.
  avgMs: number | null;
}

// Bước 38: số lượt và chi phí theo nguồn chạy (trò chuyện, bản tin, trực hệ thống, tác vụ định kỳ).
export interface AgentSourceStatDto {
  source: string;
  runs: number;
  errors: number;
  skipped: number;
  costUsd: number;
}

// Bước 41: số liệu theo nhóm người dùng (nhân sự / học sinh / khách trên website). `blocked` = lượt bị chặn trước khi gọi
// Claude (công tắc tắt, hết hạn mức, chạm trần chi phí, học sinh đang làm trắc nghiệm).
export interface AgentGroupStatDto {
  group: AgentUserGroup;
  runs: number;
  errors: number;
  blocked: number;
  costUsd: number;
  todayCostUsd: number;
  limitUsd: number;
}

// Bước 42: đánh giá 👍/👎 trong 30 ngày – chỉ số lượng, tên tool và lý do; không có nội dung trò chuyện.
export interface AgentFeedbackStatsDto {
  days: number;
  bySource: { source: string; up: number; down: number }[];
  byTool: { tool: string; up: number; down: number }[];
  reasons: { reason: string; count: number }[];
  // Lượt 👎 gần đây: đầu vào để người phát triển tự viết ca mới cho bộ đánh giá agent.
  recentDown: { at: string; source: string; reason: string | null; tools: string[] }[];
}

export interface AgentStatsDto {
  days: AgentDayStatDto[];
  byRole: { role: string; commands: number }[];
  tools: AgentToolStatDto[];
  actions: { status: string; count: number }[];
  today: {
    commands: number;
    costUsd: number;
    limits: { perUser: number; total: number; costUsd: number; hourlyAlert: number };
  };
  switches: Record<AgentSwitchKey, boolean>;
  alerts: SystemAlertDto[];
  sources: AgentSourceStatDto[];
  // Chi phí chạy tự động hôm nay và trần riêng (agent.proactive_daily_cost_usd).
  proactive: { costUsd: number; limitUsd: number };
  // Chỉ số lượng: BGH/ADMIN không xem được câu lệnh tác vụ của người khác.
  routines: { total: number; enabled: number; owners: number };
  groups: AgentGroupStatDto[];
  feedback: AgentFeedbackStatsDto;
  // Bước 44: trợ lý tìm tài liệu (số lượt, chi phí, đề xuất theo trạng thái, tỉ lệ duyệt, số bị bỏ vì sai trích dẫn).
  libraryScout: LibraryScoutStatsDto;
}

// ───────────── Sao lưu CSDL (bước 32) ─────────────

export const BACKUP_STATUSES = ['RUNNING', 'SUCCESS', 'FAILED'] as const;
export type BackupStatus = (typeof BACKUP_STATUSES)[number];
export const BACKUP_STATUS_NAMES: Record<BackupStatus, string> = {
  RUNNING: 'Đang sao lưu',
  SUCCESS: 'Thành công',
  FAILED: 'Lỗi',
};
// Giữ 7 bản gần nhất theo ngày + 4 bản Chủ nhật gần nhất (giờ Việt Nam); bản cũ hơn bị xoá khỏi kho.
export const BACKUP_KEEP_DAILY = 7;
export const BACKUP_KEEP_WEEKLY = 4;
// Bản thành công gần nhất cũ hơn ngần này giờ thì dịch vụ "Sao lưu" chuyển sang Ngừng và mở cảnh báo.
export const BACKUP_STALE_HOURS = 26;

export interface BackupDto {
  id: string;
  status: BackupStatus;
  trigger: 'schedule' | 'manual';
  triggeredByName: string | null;
  startedAt: string;
  finishedAt: string | null;
  sizeBytes: number | null;
  error: string | null;
  deleted: boolean; // đã xoá khỏi kho theo quy tắc giữ bản
}

export interface BackupOverviewDto {
  enabled: boolean; // BACKUP_ENABLED
  time: string; // backup.time (HH:mm, giờ Việt Nam)
  storage: 'local' | 'r2';
  lastSuccessAt: string | null;
  stale: boolean;
  items: BackupDto[];
}

export interface BackupDownloadDto {
  url: string; // URL ký sẵn hết hạn sau 5 phút; không bao giờ ghi vào log/CSDL
  expiresAt: string;
  filename: string;
}
