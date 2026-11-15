// Bước 43 – thông báo qua email. Danh sách loại tin được gửi email là DANH SÁCH ĐÓNG, viết tay: không bao giờ có loại nào về
// điểm, rèn luyện, tổng kết, điều chỉnh điểm, mã kích hoạt (unit test kiểm). Tin không có loại (category rỗng) không bao giờ
// đi email. Nội dung email chỉ có tiêu đề + trích ≤ 200 ký tự + nút "Xem trên cổng".
import { PORTAL_INFO, primaryPortal } from './portals.js';
import type { Permission, Role } from './roles.js';

export const EMAIL_CATEGORY_KEYS = [
  'event_reminder',
  'important_announcement',
  'task_assigned',
  'task_reminder',
  'substitution',
  'quiz_opened',
  'post_review',
  'contact_new',
  'system_alert',
  'brief',
  'task_digest',
  // Bước 44: đề xuất mới của trợ lý tìm tài liệu (gộp một tin/ngày) và tài liệu tự ẩn.
  'library_candidates',
  'library_flag',
] as const;
export type EmailCategory = (typeof EMAIL_CATEGORY_KEYS)[number];

export interface EmailCategoryInfo {
  name: string;
  // Câu "Bạn nhận thư này vì …" ở chân thư.
  reason: string;
  // Người dùng tắt được (có link huỷ nhận một chạm). false = thư bắt buộc theo vai trò.
  optOut: boolean;
  // Chỉ người có ít nhất một quyền trong danh sách mới nhận (kiểm lại lúc tạo thư). Bỏ trống = mọi tài khoản.
  permissions?: readonly Permission[];
  // Bật/tắt email nằm ở cài đặt riêng của Trợ lý AI (agent_preferences), không lưu trùng ở notification_preferences.
  managedByAgentPreferences?: boolean;
}

export const EMAIL_CATEGORIES: Record<EmailCategory, EmailCategoryInfo> = {
  event_reminder: { name: 'Nhắc sự kiện sắp diễn ra', reason: 'bạn thuộc đối tượng của sự kiện này', optOut: true },
  important_announcement: { name: 'Thông báo quan trọng', reason: 'bạn thuộc đối tượng của thông báo quan trọng này', optOut: true },
  task_assigned: { name: 'Việc được giao', reason: 'bạn được giao việc này', optOut: true, permissions: ['task:read:own', 'task:read:all', 'task:assign'] },
  task_reminder: { name: 'Nhắc hạn việc', reason: 'bạn có việc sắp tới hạn hoặc quá hạn', optOut: true, permissions: ['task:read:own', 'task:read:all', 'task:assign'] },
  substitution: { name: 'Dạy thay', reason: 'bạn được sắp dạy thay hoặc tiết của bạn có người dạy thay', optOut: true, permissions: ['timetable:read'] },
  quiz_opened: { name: 'Trắc nghiệm ôn tập mới mở', reason: 'em thuộc đối tượng làm bài này', optOut: true },
  post_review: { name: 'Bài viết được duyệt hoặc bị từ chối', reason: 'bạn là tác giả bài viết này', optOut: true, permissions: ['post:create'] },
  contact_new: { name: 'Liên hệ mới gửi tới nhà trường', reason: 'bạn phụ trách trả lời liên hệ', optOut: true, permissions: ['post:approve'] },
  system_alert: { name: 'Cảnh báo hệ thống', reason: 'bạn là quản trị hệ thống', optOut: false, permissions: ['setting:manage'] },
  brief: { name: 'Bản tin sáng', reason: 'bạn đã chọn nhận bản tin sáng qua email', optOut: true, managedByAgentPreferences: true },
  task_digest: { name: 'Bản tin tuần giao việc', reason: 'bạn đã chọn nhận bản tin tuần qua email', optOut: true, managedByAgentPreferences: true, permissions: ['task:assign'] },
  library_candidates: { name: 'Đề xuất tài liệu mới của trợ lý thư viện', reason: 'bạn duyệt tài liệu cho Thư viện số', optOut: true, permissions: ['library:manage'] },
  library_flag: { name: 'Tài liệu thư viện tự ẩn vì có vấn đề', reason: 'bạn duyệt tài liệu cho Thư viện số', optOut: true, permissions: ['library:manage'] },
};

export const isEmailCategory = (value: string): value is EmailCategory => (EMAIL_CATEGORY_KEYS as readonly string[]).includes(value);

// Người này nhận được loại tin này không (theo quyền hiện tại).
export const categoryAllowed = (category: EmailCategory, permissions: readonly string[]): boolean => {
  const need = EMAIL_CATEGORIES[category].permissions;
  return !need || need.some((p) => permissions.includes(p));
};

// Trang trên cổng mà nút "Xem trên cổng" dẫn tới, theo loại tin (mục đầu tiên có trong menu cổng của người nhận).
const CATEGORY_SLUGS: Record<EmailCategory, readonly string[]> = {
  event_reminder: ['lich'],
  important_announcement: ['thong-bao'],
  task_assigned: ['cong-viec'],
  task_reminder: ['cong-viec'],
  substitution: ['day-thay', 'thoi-khoa-bieu'],
  quiz_opened: ['trac-nghiem'],
  post_review: ['bai-viet'],
  contact_new: ['lien-he'],
  system_alert: ['loi-he-thong'],
  brief: [''],
  task_digest: ['cong-viec'],
  library_candidates: ['de-xuat-thu-vien', 'thu-vien-so'],
  library_flag: ['kho-tai-lieu', 'thu-vien-so'],
};

// Đường dẫn (bắt đầu bằng "/") trong cổng chính của người nhận; trang yêu cầu đăng nhập. Không có cổng → trang chủ.
export function portalLinkFor(roles: readonly Role[], category: EmailCategory | 'settings'): string {
  const portal = primaryPortal(roles);
  if (!portal) return '/';
  const info = PORTAL_INFO[portal];
  const wanted = category === 'settings' ? (portal === 'hoc-sinh' ? ['ho-so'] : ['tai-khoan']) : CATEGORY_SLUGS[category];
  const slug = wanted.find((w) => w === '' || w === 'tai-khoan' || info.nav.some((n) => n.slug === w));
  return slug ? `${info.path}${slug ? `/${slug}` : ''}` : info.path;
}

// ───────────── Địa chỉ nhận ─────────────

export interface NotifyAddressFacts {
  email: string | null;
  emailVerifiedAt: Date | string | null;
  notifyEmail: string | null;
  notifyEmailVerifiedAt: Date | string | null;
  emailPausedAt: Date | string | null;
}

// Địa chỉ thật để gửi: email nhận thông báo riêng đã xác minh → email đăng nhập đã xác minh → null. Đang tạm ngừng: null.
// CHƯA XÁC MINH THÌ KHÔNG BAO GIỜ GỬI.
export function notifyAddress(u: NotifyAddressFacts): string | null {
  if (u.emailPausedAt) return null;
  if (u.notifyEmail && u.notifyEmailVerifiedAt) return u.notifyEmail;
  if (u.email && u.emailVerifiedAt) return u.email;
  return null;
}

// ───────────── Chọn kênh ─────────────

export interface ChannelInput {
  category: EmailCategory | null;
  important: boolean;
  telegramLinked: boolean;
  address: string | null;
  // Người dùng còn bật email cho loại này (mặc định bật; loại không tắt được luôn true).
  emailEnabled: boolean;
  // Tuỳ chọn chung: nhận cả tin thường qua email dù đã liên kết Telegram (mặc định tắt).
  alsoRegular: boolean;
}

// Luôn có bản trên web. Chưa liên kết Telegram: loại có trong danh sách + chưa tắt + có địa chỉ → email. Đã liên kết: tin
// thường chỉ Telegram (trừ khi người đó chọn nhận cả tin thường), tin QUAN TRỌNG → Telegram và email.
export function pickChannels(i: ChannelInput): { web: true; telegram: boolean; email: boolean } {
  const email = !!i.category && !!i.address && i.emailEnabled && (!i.telegramLinked || i.important || i.alsoRegular);
  return { web: true, telegram: i.telegramLinked, email };
}

// ───────────── Nội dung ─────────────

export const EMAIL_EXCERPT_MAX = 200;
export const EMAIL_SUBJECT_MAX = 120;
export const EMAIL_SUBJECT_PREFIX = '[THPT Phan Văn Hớn] ';

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

// Chữ thường từ HTML/văn bản: bỏ thẻ, giải mã thực thể cơ bản, rút gọn khoảng trắng; cắt theo TỪ (đếm theo ký tự thật, không
// cắt đôi emoji hay chữ có dấu) và thêm "…".
export function excerpt(input: string, max = EMAIL_EXCERPT_MAX): string {
  const text = input
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|li|h\d|div|tr)>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#\d+|#x[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e.startsWith('#x') || e.startsWith('#X')) return String.fromCodePoint(parseInt(e.slice(2), 16));
      if (e.startsWith('#')) return String.fromCodePoint(Number(e.slice(1)));
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const cut = chars.slice(0, max - 1).join('');
  const space = cut.lastIndexOf(' ');
  return `${(space > max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,.;:–-]+$/, '')}…`;
}

export function emailSubject(title: string, important: boolean): string {
  const full = `${EMAIL_SUBJECT_PREFIX}${important ? 'Quan trọng: ' : ''}${title.replace(/\s+/g, ' ').trim()}`;
  const chars = Array.from(full);
  return chars.length <= EMAIL_SUBJECT_MAX ? full : `${chars.slice(0, EMAIL_SUBJECT_MAX - 1).join('')}…`;
}

// ───────────── Giờ yên lặng ─────────────

const VN_OFFSET_MS = 7 * 60 * 60 * 1000;
const minutesOf = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
};

// Thời điểm được phép gửi: trong giờ yên lặng (giờ Việt Nam, khoảng có thể qua nửa đêm) thì dời tới lúc hết giờ yên lặng.
// Ngoại lệ: dời làm thư tới sau `latest` (vd. sự kiện bắt đầu − 2 giờ) thì gửi ngay.
export function quietHoursSendAt(now: Date, quiet: { start: string; end: string } | null, latest: Date | null = null): Date {
  if (!quiet || quiet.start === quiet.end) return now;
  const start = minutesOf(quiet.start);
  const end = minutesOf(quiet.end);
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  const minute = local.getUTCHours() * 60 + local.getUTCMinutes();
  const inside = start < end ? minute >= start && minute < end : minute >= start || minute < end;
  if (!inside) return now;
  const wait = (end - minute + 24 * 60) % (24 * 60);
  const sendAt = new Date(now.getTime() + wait * 60_000 - local.getUTCSeconds() * 1000 - local.getUTCMilliseconds());
  if (latest && sendAt.getTime() > latest.getTime()) return now;
  return sendAt;
}

export const QUIET_TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

// ───────────── Nhắc sự kiện ─────────────

// Mốc nhắc (phút trước giờ bắt đầu) được chọn trong form; tối đa 2 mốc.
export const EVENT_REMIND_OPTIONS = [60, 180, 1440, 2880, 10080] as const;
export type EventRemindOffset = (typeof EVENT_REMIND_OPTIONS)[number];
export const EVENT_REMIND_NAMES: Record<EventRemindOffset, string> = {
  60: 'Trước 1 giờ',
  180: 'Trước 3 giờ',
  1440: 'Trước 1 ngày',
  2880: 'Trước 2 ngày',
  10080: 'Trước 1 tuần',
};
export const EVENT_REMIND_MAX = 2;
// Đổi giờ sự kiện sau khi đã nhắc: chỉ báo lại khi giờ bắt đầu lệch từ ngần này phút; sửa liền nhau trong 10 phút gộp một thư.
export const EVENT_RESCHEDULE_MIN_SHIFT_MIN = 15;
export const EVENT_RESCHEDULE_DEBOUNCE_MIN = 10;

// ───────────── Hàng đợi, giới hạn ─────────────

export const EMAIL_DELIVERY_STATUSES = ['QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED'] as const;
export type EmailDeliveryStatus = (typeof EMAIL_DELIVERY_STATUSES)[number];
export const EMAIL_MAX_ATTEMPTS = 3;
export const EMAIL_PAUSE_AFTER_FAILURES = 3;
// Thư kẹt ở SENDING quá ngần này phút (tiến trình chết giữa chừng) được đưa lại về QUEUED.
export const EMAIL_SENDING_STALE_MIN = 10;
// Thông báo quan trọng hết hạn gửi sau 3 ngày; nhắc sự kiện hết hạn lúc sự kiện bắt đầu.
export const IMPORTANT_EMAIL_TTL_HOURS = 72;
export const VERIFY_LINKS_PER_DAY = 5;
export const VERIFY_TOKEN_HOURS = 24;

// Thư bảo mật (link quên mật khẩu, báo mật khẩu/email vừa đổi). Email đăng nhập luôn nhận. Email nhận thông báo đã xác minh:
// - nhân sự: dùng ngay;
// - học sinh: báo tin ngay, nhưng chỉ nhận link quên mật khẩu sau STUDENT_RESET_WAIT_HOURS kể từ lúc xác minh (người mượn
//   được máy đang đăng nhập không thể gắn email của mình rồi chiếm tài khoản ngay).
export const STUDENT_RESET_WAIT_HOURS = 72;

export interface SecurityAddressFacts {
  email: string | null;
  notifyEmail: string | null;
  notifyEmailVerifiedAt: Date | null;
  student: boolean;
}

// Lúc email nhận thông báo của học sinh bắt đầu nhận được link quên mật khẩu (null: chưa xác minh).
export function studentResetReadyAt(verifiedAt: Date | null): Date | null {
  return verifiedAt ? new Date(verifiedAt.getTime() + STUDENT_RESET_WAIT_HOURS * 3600_000) : null;
}

export function securityAddresses(u: SecurityAddressFacts, purpose: 'reset' | 'notice', now = new Date()): string[] {
  const list: string[] = [];
  if (u.email) list.push(u.email);
  if (u.notifyEmail && u.notifyEmailVerifiedAt) {
    const ready = purpose === 'notice' || !u.student || studentResetReadyAt(u.notifyEmailVerifiedAt)!.getTime() <= now.getTime();
    if (ready) list.push(u.notifyEmail);
  }
  return [...new Map(list.map((a) => [a.trim().toLowerCase(), a])).values()];
}

// Lỗi SMTP: 5xx (hộp thư không tồn tại, bị từ chối) là VĨNH VIỄN; còn lại (4xx, mất kết nối, hết giờ) là TẠM THỜI.
export function smtpFailureKind(err: { responseCode?: number; code?: string } | null | undefined): 'permanent' | 'temporary' {
  const code = err?.responseCode;
  return typeof code === 'number' && code >= 500 && code < 600 ? 'permanent' : 'temporary';
}

// Giãn cách thử lại (phút) theo số lần đã thử: 1 → 5, 2 → 30.
export const retryDelayMinutes = (attempts: number): number => (attempts <= 1 ? 5 : 30);

// ───────────── DTO ─────────────

export type NotifyEmailState = 'none' | 'pending' | 'verified' | 'paused';

export interface NotifyEmailDto {
  // Địa chỉ nhận đang dùng (đã che bớt, vd. "ng***@gmail.com") – chỉ trả cho chính người đó.
  current: string | null;
  source: 'notify' | 'login' | null;
  state: NotifyEmailState;
  // Email nhận thông báo riêng (đầy đủ, chỉ chính người đó thấy) và trạng thái.
  notifyEmail: string | null;
  notifyEmailVerified: boolean;
  // Email đăng nhập do nhà trường cấp (nhân sự, hoặc học sinh được nhập kèm email) và đã xác minh chưa.
  loginEmail: string | null;
  loginEmailVerified: boolean;
  canUseLoginEmail: boolean;
  telegramLinked: boolean;
  // Bổ sung bước 43: nhân sự dùng email nhận thông báo đã xác minh để đăng nhập (song song với tài khoản cấp sẵn).
  notifyLogin: boolean;
  canUseNotifyForLogin: boolean;
  // Email nhận thông báo đã nhận được link quên mật khẩu chưa; học sinh phải chờ sau khi xác minh (ISO, null = không chờ).
  resetUsable: boolean;
  resetReadyAt: string | null;
}

export interface NotificationPreferenceDto {
  category: EmailCategory;
  name: string;
  optOut: boolean;
  emailEnabled: boolean;
  // Loại có cài đặt riêng (bản tin sáng/bản tin tuần): chỉ hiện trạng thái, chỉnh ở trang Trợ lý AI.
  managedElsewhere: boolean;
}

export interface NotificationPreferencesDto {
  categories: NotificationPreferenceDto[];
  alsoRegular: boolean;
  quietStart: string | null;
  quietEnd: string | null;
}

export interface EmailStatsDto {
  today: { sent: number; failed: number; queued: number; deferred: number; skipped: number };
  dailyMax: number;
  verifiedByRole: { role: string; verified: number; total: number }[];
  paused: number;
}
