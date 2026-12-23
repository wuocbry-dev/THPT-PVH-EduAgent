import { SOCIAL_SUGGESTION_KEEP_DAYS, type SettingKey } from '@pvh/shared';

// Bước 37 – lưu giữ dữ liệu. Danh sách ĐÓNG các bảng job hằng đêm được xoá (mỗi mục một câu lệnh cố định trong
// retention.service.ts) và các bảng không bao giờ bị xoá tự động. Unit test khẳng định hai danh sách không giao nhau.

export type PurgeKind =
  | 'audit_logs'
  | 'audit_logs_sensitive'
  | 'notifications'
  | 'announcement_reads'
  | 'library_views'
  | 'quiz_attempts'
  | 'agent_actions'
  | 'email_deliveries'
  | 'event_reminders'
  | 'email_tokens'
  | 'library_candidates'
  | 'library_reports'
  | 'library_scout_runs'
  | 'social_posts'
  | 'occasion_suggestions';

export interface PurgeSpec {
  kind: PurgeKind;
  table: string; // bảng bị xoá dòng
  // Số ngày giữ: khoá cấu hình, hoặc cố định (`fixedDays`) cho dữ liệu kỹ thuật không cần chỉnh.
  setting: SettingKey | null;
  fixedDays?: number;
  label: string;
}

// Bước 43: dấu đã nhắc sự kiện và mã xác minh email đã dùng/hết hạn giữ cố định 30 ngày.
export const EMAIL_TECH_KEEP_DAYS = 30;
// Bước 44: đề xuất của trợ lý thư viện đã từ chối/hết hạn/bị bỏ giữ 180 ngày (tệp đã xoá lúc xử lý); báo cáo của tài liệu
// đã bị xoá (item_id rỗng) giữ 30 ngày.
export const LIBRARY_CANDIDATE_KEEP_DAYS = 180;
export const LIBRARY_ORPHAN_REPORT_KEEP_DAYS = 30;
// Bước 45: lượt tìm của trợ lý thư viện (đã kết thúc) giữ 180 ngày; đề xuất còn lại thì run_id về rỗng.
export const LIBRARY_SCOUT_RUN_KEEP_DAYS = 180;
// Bước 54: bài mạng xã hội nháp/đã huỷ/bỏ qua/lỗi; bài đã đăng (kể cả đã gỡ, chờ đăng tay) giữ làm lịch sử.
export const SOCIAL_POST_KEEP_DAYS = 180;

export const PURGE_SPECS: readonly PurgeSpec[] = [
  { kind: 'audit_logs', table: 'audit_logs', setting: 'retention.audit_days', label: 'Nhật ký hoạt động thường' },
  { kind: 'audit_logs_sensitive', table: 'audit_logs', setting: 'retention.audit_sensitive_days', label: 'Nhật ký điểm, phân quyền, tài khoản' },
  { kind: 'notifications', table: 'notifications', setting: 'retention.notifications_read_days', label: 'Thông báo hệ thống đã đọc' },
  { kind: 'announcement_reads', table: 'announcement_reads', setting: 'retention.announcement_reads_days', label: 'Dấu đã đọc của thông báo hết hạn' },
  { kind: 'library_views', table: 'library_views', setting: 'retention.library_views_days', label: 'Lượt đọc thư viện theo ngày' },
  { kind: 'quiz_attempts', table: 'quiz_attempts', setting: 'retention.quiz_attempts_days', label: 'Lượt làm trắc nghiệm của bài đã ẩn' },
  { kind: 'agent_actions', table: 'agent_actions', setting: 'retention.agent_actions_days', label: 'Yêu cầu xác nhận của Trợ lý AI' },
  { kind: 'email_deliveries', table: 'email_deliveries', setting: 'retention.email_deliveries_days', label: 'Nhật ký gửi email thông báo' },
  { kind: 'event_reminders', table: 'event_reminders', setting: null, fixedDays: EMAIL_TECH_KEEP_DAYS, label: 'Dấu đã nhắc của sự kiện đã qua' },
  { kind: 'email_tokens', table: 'user_tokens', setting: null, fixedDays: EMAIL_TECH_KEEP_DAYS, label: 'Mã xác minh email đã dùng hoặc hết hạn' },
  {
    kind: 'library_candidates',
    table: 'library_candidates',
    setting: null,
    fixedDays: LIBRARY_CANDIDATE_KEEP_DAYS,
    label: 'Đề xuất của trợ lý thư viện đã từ chối, hết hạn hoặc bị bỏ',
  },
  { kind: 'library_reports', table: 'library_reports', setting: null, fixedDays: LIBRARY_ORPHAN_REPORT_KEEP_DAYS, label: 'Báo cáo của tài liệu đã xoá' },
  { kind: 'library_scout_runs', table: 'library_scout_runs', setting: null, fixedDays: LIBRARY_SCOUT_RUN_KEEP_DAYS, label: 'Lượt tìm của trợ lý thư viện đã xong' },
  { kind: 'social_posts', table: 'social_posts', setting: null, fixedDays: SOCIAL_POST_KEEP_DAYS, label: 'Bài mạng xã hội nháp, đã huỷ, bỏ qua hoặc lỗi' },
  {
    kind: 'occasion_suggestions',
    table: 'occasion_suggestions',
    setting: null,
    fixedDays: SOCIAL_SUGGESTION_KEEP_DAYS,
    label: 'Nháp bài theo dịp đã dùng, bỏ qua hoặc lỗi',
  },
];

// Bảng KHÔNG BAO GIỜ bị job lưu giữ xoá: điểm và lịch sử điểm, tổng kết, rèn luyện, xếp lớp, chuyển lớp, lịch sử sửa bài
// và thông báo, chuyển năm học, sao lưu.
export const PROTECTED_TABLES = [
  'scores',
  'score_history',
  'term_results',
  'term_result_versions',
  'term_result_subjects',
  'grading_policies',
  'conduct_ratings',
  'conduct_history',
  'class_enrollments',
  'class_transfers',
  'post_revisions',
  'announcement_revisions',
  'year_rollovers', 'rollover_items', 'rollover_skips',
  'backups',
  // Bước 53: phiếu liên lạc (đợt, dữ liệu GVCN nhập, bản chụp, xác nhận của cha mẹ) – không bao giờ dọn.
  'report_periods',
  'report_cards',
  'report_card_versions',
  'report_card_subjects',
  'report_card_regular_scores',
  'report_acks',
] as const;

// Bảng con bị xoá dây chuyền theo bảng được xoá (khoá ngoại ON DELETE CASCADE): quiz_attempts → quiz_answers.
export const CASCADED_TABLES: Record<string, readonly string[]> = { quiz_attempts: ['quiz_answers'] };

// Nhật ký giữ lâu hơn: thao tác về điểm, đợt thi, rèn luyện, tổng kết, chuyển năm, vai trò/quyền, tài khoản, đăng nhập,
// danh sách/mã kích hoạt. So khớp theo tiền tố của `action`.
export const SENSITIVE_AUDIT_PREFIXES = [
  'score.',
  'scores.',
  'assessment.',
  'adjustment.',
  'conduct.',
  'term.',
  'rollover.',
  'role.',
  'user.',
  'auth.',
  'roster.',
  'activation.',
] as const;

export const isSensitiveAudit = (action: string): boolean => SENSITIVE_AUDIT_PREFIXES.some((p) => action.startsWith(p));

// Mẫu LIKE tương ứng (dấu gạch dưới trong tiền tố được thoát để khớp đúng chữ).
export const sensitiveLikePatterns = (): string[] => SENSITIVE_AUDIT_PREFIXES.map((p) => `${p.replace(/_/g, '\\_')}%`);

const DAY_MS = 24 * 60 * 60 * 1000;

// Mốc xoá: dữ liệu cũ hơn `days` ngày tính tới `now`. Số ngày sai (thiếu, quá nhỏ) thì dùng mặc định, không bao giờ < 30.
export function cutoffOf(now: Date, days: number, fallback: number): Date {
  const safe = Number.isInteger(days) && days >= 30 ? days : fallback;
  return new Date(now.getTime() - safe * DAY_MS);
}

export const PURGE_BATCH = 5000;
// Mỗi loại tối đa ngần này lô mỗi đêm (5.000 × 200 = 1 triệu dòng), còn lại để đêm sau: không giữ khoá bảng lâu.
export const PURGE_MAX_BATCHES = 200;
