import { HOME_SECTION_INFO, HOME_SECTIONS } from './home.js';
import { DEFAULT_RANKING_RULES } from './ranking.js';
import { DEFAULT_SCORE_FORMULA } from './scores.js';
import { defaultTimetableFrame } from './timetable.js';

// ───────────────────────────── Nhật ký hoạt động (F16) ─────────────────────────────

export const AUDIT_CHANNELS = ['web', 'telegram', 'scheduler'] as const;
export type AuditChannelName = (typeof AUDIT_CHANNELS)[number];

export const AUDIT_CHANNEL_NAMES: Record<AuditChannelName, string> = {
  web: 'Web',
  telegram: 'Telegram',
  scheduler: 'Bộ lập lịch',
};

// GET /api/audit-logs
export interface AuditLogDto {
  id: string;
  createdAt: string;
  userId: string | null;
  userName: string | null;
  channel: string;
  action: string;
  targetType: string | null;
  targetId: string | null;
  // { params, ok, error } do AuditLogService ghi.
  payload: unknown;
  ip: string | null;
}

// Phân trang theo con trỏ: truyền nextCursor của trang trước vào `cursor`; null = hết.
export interface AuditLogPageDto {
  items: AuditLogDto[];
  nextCursor: string | null;
}

// GET /api/audit-logs/filters: giá trị để dựng bộ lọc
export interface AuditFiltersDto {
  users: { id: string; name: string }[];
  actions: string[];
}

// ───────────────────────────── Cấu hình hệ thống (F17) ─────────────────────────────

// Danh sách khóa cho phép của bảng system_settings. Không bao giờ lưu API key hay bí mật ở đây
// (chúng nằm trong .env). Schema kiểm tra từng khóa nằm ở apps/api (features/settings).
export const SETTING_KEYS = [
  'school.name',
  'school.address',
  'school.phone',
  'school.email',
  'school.map_url',
  'site.hero_kind',
  'site.hero_media_id',
  'site.hero_video_id',
  'site.hero_layout',
  'site.hero_height',
  'site.hero_focus',
  'site.hero_zoom',
  'site.hero_overlay',
  'site.hero_badge',
  'site.hero_tagline',
  'site.home_sections',
  'report.daily_time',
  'reminder.hours_before',
  'backup.time',
  'telegram.review_notify',
  'telegram.admin_alerts',
  'monitor.error_spike',
  'monitor.job_failures',
  'monitor.login_failures',
  'monitor.r2_quota_gb',
  'monitor.r2_warn_percent',
  'agent.enabled',
  'agent.sensitive_tools',
  'telegram.bot_enabled',
  'agent.daily_per_user',
  'agent.daily_total',
  'agent.daily_cost_usd',
  'agent.hourly_alert',
  'agent.proactive_daily_cost_usd',
  'agent.routines_per_user',
  'agent.brief_holidays',
  'agent.plan_max_steps',
  'agent.students_enabled',
  'agent.student_daily_per_user',
  'agent.student_daily_cost_usd',
  'agent.public_enabled',
  'agent.public_hourly_per_ip',
  'agent.public_daily_cost_usd',
  'agent.library_scout_daily_cost_usd',
  'agent.monthly_budget_usd',
  'library.scout_enabled',
  'library.scout_daily_max',
  'library.scout_time',
  'library.scout_auto_schedule',
  'library.scout_manual_daily_max',
  'library.scout_manual_per_user',
  'library.report_hide_threshold',
  'teaching.default_quota',
  'timetable.frame',
  'scores.formula',
  'scores.ranking',
  'report.authority_line',
  'report.show_national_motto',
  'social.enabled',
  'social.hashtags',
  'social.daily_max',
  'social.late_max_minutes',
  'social.zalo_manual',
  'academic.graduate_lock_days',
  'academic.elective_review_below',
  'retention.audit_days',
  'retention.audit_sensitive_days',
  'retention.notifications_read_days',
  'retention.announcement_reads_days',
  'retention.library_views_days',
  'retention.quiz_attempts_days',
  'retention.agent_actions_days',
  'retention.email_deliveries_days',
  'mail.notify_enabled',
  'mail.per_minute',
  'mail.daily_max',
  'notify.quiet_start',
  'notify.quiet_end',
  'notify.teacher_important_per_week',
  'notify.event_default_offsets',
  'monitor.mail_fail_rate',
] as const;
export type SettingKey = (typeof SETTING_KEYS)[number];

export interface SettingMeta {
  label: string;
  description: string;
  // Giá trị dùng khi chưa cấu hình.
  defaultValue: string;
  // true = được để trống (xóa cấu hình, quay về mặc định/"Đang cập nhật").
  optional: boolean;
  // Kiểu ô nhập trên giao diện.
  // toggle = công tắc bật/tắt, giá trị lưu là 'true' hoặc 'false'.
  // media = chọn một ảnh trong thư viện ảnh của các bài đã đăng (lưu mã media).
  // Bước 49: video = chọn một video trong bài đã đăng; focus = bấm lên ảnh banner để đặt điểm lấy nét ("x,y");
  // checklist = ô đánh dấu theo `options`, lưu danh sách phân cách dấu phẩy.
  input: 'text' | 'tel' | 'email' | 'url' | 'time' | 'number' | 'toggle' | 'json' | 'media' | 'select' | 'video' | 'focus' | 'checklist';
  // Bước 46: input = 'select' – các giá trị được chọn (máy chủ kiểm lại bằng zod).
  options?: readonly { value: string; label: string }[];
}

export const SETTING_META: Record<SettingKey, SettingMeta> = {
  'school.name': {
    label: 'Tên trường',
    description: 'Hiển thị ở đầu và cuối website công khai.',
    defaultValue: 'Trường THPT Phan Văn Hớn',
    optional: false,
    input: 'text',
  },
  'school.address': {
    label: 'Địa chỉ',
    description: 'Hiển thị ở chân trang và trang Liên hệ.',
    defaultValue: 'Khu tái định cư 38ha, phường Đông Hưng Thuận, TP.HCM',
    optional: false,
    input: 'text',
  },
  'school.phone': {
    label: 'Số điện thoại',
    description: 'Để trống nếu chưa có (website hiện "Đang cập nhật").',
    defaultValue: '',
    optional: true,
    input: 'tel',
  },
  'school.email': {
    label: 'Email',
    description: 'Để trống nếu chưa có (website hiện "Đang cập nhật").',
    defaultValue: '',
    optional: true,
    input: 'email',
  },
  'school.map_url': {
    label: 'Liên kết bản đồ',
    description: 'Địa chỉ https của bản đồ chỉ đúng vị trí trường; để trống thì tìm theo địa chỉ.',
    defaultValue: '',
    optional: true,
    input: 'url',
  },
  'site.hero_media_id': {
    label: 'Ảnh banner trang chủ',
    description:
      'Tải ảnh từ máy lên hoặc chọn ảnh trong các bài đã đăng. Để trống thì trang chủ dùng ảnh đại diện của tin mới nhất. Ảnh của bài bị gỡ sẽ tự thôi hiển thị.',
    defaultValue: '',
    optional: true,
    input: 'media',
  },
  'site.hero_kind': {
    label: 'Banner là',
    description: 'Ảnh hoặc video. Video chỉ tự phát trên màn hình lớn; điện thoại và người bật giảm chuyển động/tiết kiệm dữ liệu chỉ thấy ảnh bìa kèm nút phát.',
    defaultValue: 'image',
    optional: false,
    input: 'select',
    options: [
      { value: 'image', label: 'Ảnh' },
      { value: 'video', label: 'Video' },
    ],
  },
  'site.hero_video_id': {
    label: 'Video banner',
    description: 'Tải video từ máy lên hoặc chọn video trong các bài đã đăng (tối đa 20 MB; nên 720p hoặc 1080p, 10–30 giây, không tiếng). Video của bài bị gỡ sẽ tự thôi hiển thị.',
    defaultValue: '',
    optional: true,
    input: 'video',
  },
  'site.hero_layout': {
    label: 'Kiểu banner',
    description: 'Tràn màn hình (rộng hết hai mép) hoặc bằng bố cục (thẳng mép với nội dung bên dưới).',
    defaultValue: 'full',
    optional: false,
    input: 'select',
    options: [
      { value: 'full', label: 'Tràn màn hình' },
      { value: 'contained', label: 'Bằng bố cục' },
    ],
  },
  'site.hero_height': {
    label: 'Chiều cao banner',
    description: 'Thấp, vừa hoặc cao (tính theo chiều cao màn hình, điện thoại thấp hơn).',
    defaultValue: 'medium',
    optional: false,
    input: 'select',
    options: [
      { value: 'low', label: 'Thấp' },
      { value: 'medium', label: 'Vừa' },
      { value: 'high', label: 'Cao' },
    ],
  },
  'site.hero_overlay': {
    label: 'Lớp phủ trên banner',
    description: 'Không phủ: thấy rõ ảnh/video, chữ chỉ có viền bóng. Ảnh sáng làm chữ khó đọc thì chọn một mức phủ xanh navy.',
    defaultValue: 'none',
    optional: false,
    input: 'select',
    options: [
      { value: 'none', label: 'Không phủ' },
      { value: 'light', label: 'Nhạt' },
      { value: 'medium', label: 'Vừa' },
      { value: 'strong', label: 'Đậm' },
    ],
  },
  'site.hero_focus': {
    label: 'Căn chỉnh ảnh/video banner',
    description:
      'Khung theo tỉ lệ banner trên máy tính. Tự động cắt: phủ kín khung, lấy phần giữa. Tự căn chỉnh: kéo ảnh trong khung và phóng to. Điện thoại dùng cùng điểm lấy nét (xem khung xem trước).',
    defaultValue: '50,50',
    optional: false,
    input: 'focus',
  },
  'site.hero_zoom': {
    label: 'Phóng to banner',
    description: 'Phần trăm phóng to khi tự căn chỉnh, từ 100 đến 300.',
    defaultValue: '100',
    optional: false,
    input: 'number',
  },
  'site.hero_badge': {
    label: 'Nhãn trên tiêu đề',
    description: 'Dòng chữ nhỏ phía trên tên trường, tối đa 40 ký tự. Để trống thì dùng mặc định.',
    defaultValue: 'Năm học 2026–2027',
    optional: true,
    input: 'text',
  },
  'site.hero_tagline': {
    label: 'Câu giới thiệu',
    description: 'Đoạn ngắn dưới tên trường, tối đa 200 ký tự, chữ thường. Để trống thì dùng mặc định.',
    defaultValue:
      'Năm đặt nền móng: ổn định chuyên môn, xây dựng nền nếp và văn hóa trường học, từng bước phát triển giáo dục STEM, môi trường tiếng Anh và tiếp cận công nghệ.',
    optional: true,
    input: 'text',
  },
  'site.home_sections': {
    label: 'Các khối trên trang chủ',
    description: 'Bỏ chọn để ẩn khối. Thứ tự cố định; khối không có dữ liệu tự ẩn.',
    defaultValue: '',
    optional: true,
    input: 'checklist',
    options: HOME_SECTIONS.map((s) => ({ value: s, label: `${HOME_SECTION_INFO[s].label} – ${HOME_SECTION_INFO[s].description}` })),
  },
  'report.daily_time': {
    label: 'Giờ gửi báo cáo ngày',
    description: 'Giờ Việt Nam (HH:mm) bộ lập lịch gửi báo cáo tóm tắt hằng ngày qua Telegram.',
    defaultValue: '07:00',
    optional: false,
    input: 'time',
  },
  'backup.time': {
    label: 'Giờ sao lưu cơ sở dữ liệu',
    description:
      'Giờ Việt Nam (HH:mm) chạy sao lưu tự động mỗi đêm (cần BACKUP_ENABLED=true trong .env của API). Nên chọn giờ ít người dùng.',
    defaultValue: '02:00',
    optional: false,
    input: 'time',
  },
  'reminder.hours_before': {
    label: 'Nhắc việc trước hạn (giờ)',
    description: 'Số giờ trước hạn chót mà hệ thống nhắc người phụ trách (1–168).',
    defaultValue: '24',
    optional: false,
    input: 'number',
  },
  'telegram.review_notify': {
    label: 'Báo người duyệt qua Telegram khi có bài gửi duyệt',
    description: 'Bật: người có quyền duyệt đã liên kết Telegram nhận ngay tin kèm nội dung bài (và nút Xem toàn văn, Duyệt đăng, Từ chối).',
    defaultValue: 'true',
    optional: false,
    input: 'toggle',
  },
  'telegram.admin_alerts': {
    label: 'Cảnh báo hệ thống qua Telegram',
    description: 'Bật: người có quyền xem hệ thống nhận cảnh báo khi dịch vụ ngừng/hồi phục, lỗi tăng đột biến, job thất bại, kho R2 sắp đầy và bất thường đăng nhập (người chưa liên kết Telegram nhận trong hộp thông báo).',
    defaultValue: 'true',
    optional: false,
    input: 'toggle',
  },
  'monitor.error_spike': {
    label: 'Ngưỡng lỗi máy chủ (5 phút)',
    description: 'Số lỗi 5xx trong 5 phút để báo "lỗi tăng đột biến" (1–1000).',
    defaultValue: '10',
    optional: false,
    input: 'number',
  },
  'monitor.job_failures': {
    label: 'Ngưỡng job thất bại liên tiếp',
    description: 'Số job của cùng một hàng đợi thất bại hẳn (hết lượt thử) liên tiếp để báo (1–100).',
    defaultValue: '3',
    optional: false,
    input: 'number',
  },
  'monitor.login_failures': {
    label: 'Ngưỡng đăng nhập sai của một tài khoản (15 phút)',
    description: 'Số lần sai mật khẩu của cùng một tài khoản (mọi IP) trong 15 phút để báo (3–1000).',
    defaultValue: '10',
    optional: false,
    input: 'number',
  },
  'monitor.r2_quota_gb': {
    label: 'Dung lượng R2 được dùng (GB)',
    description: 'Tổng dung lượng của gói R2 (gói miễn phí: 10 GB), dùng để tính phần trăm đã dùng (1–100000).',
    defaultValue: '10',
    optional: false,
    input: 'number',
  },
  'monitor.r2_warn_percent': {
    label: 'Cảnh báo khi R2 dùng quá (%)',
    description: 'Phần trăm dung lượng R2 (cả hai bucket) để báo sắp đầy (1–100).',
    defaultValue: '80',
    optional: false,
    input: 'number',
  },
  'agent.enabled': {
    label: 'Bật Trợ lý AI (công tắc khẩn cấp)',
    description: 'Tắt: mọi lệnh tới Trợ lý AI trên web và Telegram bị từ chối ngay, kèm thông báo tạm dừng. Dùng khi có sự cố hoặc chi phí vượt kiểm soát.',
    defaultValue: 'true',
    optional: false,
    input: 'toggle',
  },
  'agent.sensitive_tools': {
    label: 'Cho Trợ lý AI đề xuất thao tác nhạy cảm',
    description: 'Tắt: Trợ lý AI không còn các thao tác cần xác nhận 2 bước (duyệt, hẹn giờ, đăng, gỡ bài...), và các yêu cầu đang chờ cũng không xác nhận được.',
    defaultValue: 'true',
    optional: false,
    input: 'toggle',
  },
  'telegram.bot_enabled': {
    label: 'Bot Telegram nhận lệnh',
    description: 'Tắt: bot trả lời "tạm ngưng" cho mọi tin nhắn và nút bấm. Thông báo và cảnh báo cho quản trị vẫn được gửi.',
    defaultValue: 'true',
    optional: false,
    input: 'toggle',
  },
  'agent.daily_per_user': {
    label: 'Số lệnh Trợ lý AI tối đa mỗi người/ngày',
    description: 'Vượt thì Trợ lý AI từ chối lịch sự đến hết ngày (giờ Việt Nam) (1–10000).',
    defaultValue: '100',
    optional: false,
    input: 'number',
  },
  'agent.daily_total': {
    label: 'Số lệnh Trợ lý AI tối đa toàn hệ thống/ngày',
    description: 'Tổng mọi người dùng, tính theo ngày giờ Việt Nam (1–1000000).',
    defaultValue: '1000',
    optional: false,
    input: 'number',
  },
  'agent.daily_cost_usd': {
    label: 'Chi phí Claude tối đa mỗi ngày (USD)',
    description: 'Cộng chi phí Claude báo về sau mỗi lệnh; đạt mức này thì Trợ lý AI dừng đến hết ngày. Ví dụ 5 hoặc 2.5.',
    defaultValue: '5',
    optional: false,
    input: 'text',
  },
  'agent.hourly_alert': {
    label: 'Báo lạm dụng khi một người ra quá số lệnh/giờ',
    description: 'Chỉ báo cho quản trị, không chặn người dùng (1–10000).',
    defaultValue: '40',
    optional: false,
    input: 'number',
  },
  'agent.proactive_daily_cost_usd': {
    label: 'Chi phí Claude tối đa mỗi ngày cho phần chạy tự động (USD)',
    description:
      'Gồm bản tin sáng, chẩn đoán cảnh báo cho quản trị và tác vụ định kỳ; nằm trong chi phí tối đa mỗi ngày ở trên. Chạm mức này thì bản tin gửi dạng gạch đầu dòng, chẩn đoán và tác vụ định kỳ bỏ qua lượt đó, nhân sự vẫn trò chuyện được. Ví dụ 1 hoặc 0.5.',
    defaultValue: '1',
    optional: false,
    input: 'text',
  },
  'agent.routines_per_user': {
    label: 'Số tác vụ định kỳ tối đa mỗi người',
    description: 'Tác vụ tự động do nhân sự đặt qua Trợ lý AI (0–50; 0 = không cho đặt mới).',
    defaultValue: '5',
    optional: false,
    input: 'number',
  },
  'agent.brief_holidays': {
    label: 'Ngày nghỉ không gửi bản tin sáng',
    description: 'Các ngày dd/mm/yyyy, cách nhau bằng dấu phẩy (vd. 01/01/2027, 29/04/2027). Chủ nhật luôn không gửi.',
    defaultValue: '',
    optional: true,
    input: 'text',
  },
  'agent.plan_max_steps': {
    label: 'Số bước tối đa của một kế hoạch Trợ lý AI',
    description: 'Kế hoạch nhiều bước (sự kiện, thông báo, giao việc, bài viết…) xác nhận một lần; 1–20, mặc định 8.',
    defaultValue: '8',
    optional: false,
    input: 'number',
  },
  'agent.students_enabled': {
    label: 'Cho học sinh dùng Trợ lý học tập ("Hỏi bài")',
    description:
      'Học sinh hỏi bài, trợ lý chỉ trả lời từ tài liệu Thư viện số em được đọc, luôn ghi nguồn, không làm hộ bài, tạm khoá khi em đang làm trắc nghiệm. Không lưu nội dung câu hỏi. Mặc định tắt: chỉ bật khi nhà trường đã đồng ý.',
    defaultValue: 'false',
    optional: false,
    input: 'toggle',
  },
  'agent.student_daily_per_user': {
    label: 'Số câu hỏi tối đa của mỗi học sinh/ngày',
    description: 'Tính theo ngày giờ Việt Nam (1–1000).',
    defaultValue: '20',
    optional: false,
    input: 'number',
  },
  'agent.student_daily_cost_usd': {
    label: 'Chi phí Claude tối đa mỗi ngày cho học sinh (USD)',
    description: 'Riêng cho Trợ lý học tập, tách khỏi chi phí của nhân sự; chạm mức này thì học sinh tạm không hỏi được đến hết ngày. Ví dụ 2 hoặc 1.5.',
    defaultValue: '2',
    optional: false,
    input: 'text',
  },
  'agent.public_enabled': {
    label: 'Bật ô "Hỏi nhà trường" trên website',
    description:
      'Khách (không đăng nhập) hỏi về tuyển sinh, sự kiện, tin tức, liên hệ; trợ lý chỉ đọc dữ liệu công khai, không lưu lịch sử. Mặc định tắt: chỉ bật khi nhà trường đã đồng ý.',
    defaultValue: 'false',
    optional: false,
    input: 'toggle',
  },
  'agent.public_hourly_per_ip': {
    label: 'Số câu hỏi tối đa mỗi giờ của một địa chỉ IP trên website',
    description: 'Chống lạm dụng ô "Hỏi nhà trường" (1–1000).',
    defaultValue: '10',
    optional: false,
    input: 'number',
  },
  'agent.public_daily_cost_usd': {
    label: 'Chi phí Claude tối đa mỗi ngày cho hỏi đáp trên website (USD)',
    description: 'Riêng cho ô "Hỏi nhà trường", tách khỏi chi phí của nhân sự; chạm mức này thì ô hỏi đáp báo tạm ngưng đến hết ngày. Ví dụ 1 hoặc 0.5.',
    defaultValue: '1',
    optional: false,
    input: 'text',
  },
  'agent.library_scout_daily_cost_usd': {
    label: 'Chi phí Claude tối đa mỗi ngày cho trợ lý tìm tài liệu (USD)',
    description:
      'Riêng cho trợ lý tìm tài liệu của Thư viện số (lượt tự động và "Yêu cầu đề xuất thêm"), tách khỏi chi phí của nhân sự, học sinh, khách. Chạm mức này thì lượt tìm của hôm nay dừng. Mặc định 1 USD/ngày; đặt cao hơn thì nên đổi lịch tự động sang "2 lần mỗi tuần" hoặc "tắt" (nhóm Thư viện số) để không tiêu đủ mức mỗi ngày. Mỗi lượt tối đa theo LIBRARY_SCOUT_RUN_BUDGET_USD.',
    defaultValue: '1',
    optional: false,
    input: 'text',
  },
  'agent.monthly_budget_usd': {
    label: 'Ngân sách AI mỗi tháng (USD)',
    description:
      'Số tiền dự định dành cho AI mỗi tháng (ví dụ số dư của key). Chỉ để so sánh trong khung "Tổng quan ngân sách AI": tổng các trần chi phí mỗi ngày × 30 vượt số này thì hiện cảnh báo. Không tự chặn AI. Để trống nếu không dùng.',
    defaultValue: '',
    optional: true,
    input: 'text',
  },
  'library.scout_enabled': {
    label: 'Bật trợ lý tìm tài liệu cho Thư viện số',
    description:
      'Mỗi ngày trợ lý tự tìm sách, đề thi, học liệu ở các nguồn được phép (trang Nguồn tài liệu của thủ thư) và đề xuất cho thủ thư/Ban giám hiệu duyệt. Chưa duyệt thì không hiện. Mặc định tắt.',
    defaultValue: 'false',
    optional: false,
    input: 'toggle',
  },
  'library.scout_daily_max': {
    label: 'Số đề xuất tối đa mỗi ngày của trợ lý tìm tài liệu',
    description: 'Từ 1 đến 10 (trần cứng ở biến môi trường LIBRARY_SCOUT_MAX_PER_DAY). Đề xuất bị bỏ vì sai trích dẫn không tính.',
    defaultValue: '5',
    optional: false,
    input: 'number',
  },
  'library.scout_time': {
    label: 'Giờ trợ lý tìm tài liệu chạy mỗi ngày',
    description: 'Giờ Việt Nam, nên chọn giờ ít người dùng (mặc định 02:30).',
    defaultValue: '02:30',
    optional: false,
    input: 'time',
  },
  'library.scout_auto_schedule': {
    label: 'Lịch chạy tự động của trợ lý tìm tài liệu',
    description:
      'Mỗi ngày, hai lần mỗi tuần (thứ Hai và thứ Năm), hoặc tắt (chỉ chạy khi thủ thư/Ban giám hiệu bấm "Yêu cầu đề xuất thêm"). Giờ chạy theo ô trên. Công tắc "Bật trợ lý tìm tài liệu" vẫn là công tắc tổng.',
    defaultValue: 'daily',
    optional: false,
    input: 'select',
    options: [
      { value: 'daily', label: 'Mỗi ngày' },
      { value: 'twice_weekly', label: 'Thứ Hai và thứ Năm' },
      { value: 'off', label: 'Tắt (chỉ bấm tay)' },
    ],
  },
  'library.scout_manual_daily_max': {
    label: 'Số đề xuất tối đa mỗi ngày theo yêu cầu của thủ thư/BGH',
    description:
      'Tổng số đề xuất toàn trường mỗi ngày khi thủ thư/Ban giám hiệu bấm "Yêu cầu đề xuất thêm" (1–20, không vượt biến môi trường LIBRARY_SCOUT_MANUAL_MAX_PER_DAY). Riêng với lượt tự động; vẫn tính vào chi phí tối đa của trợ lý.',
    defaultValue: '10',
    optional: false,
    input: 'number',
  },
  'library.scout_manual_per_user': {
    label: 'Số lần mỗi người được yêu cầu đề xuất thêm mỗi ngày',
    description: 'Mỗi thủ thư/Ban giám hiệu bấm "Yêu cầu đề xuất thêm" tối đa ngần này lần mỗi ngày (1–10). Lượt không ra đề xuất nào hoặc bị lỗi được hoàn lại.',
    defaultValue: '3',
    optional: false,
    input: 'number',
  },
  'library.report_hide_threshold': {
    label: 'Số người báo để tự ẩn tài liệu',
    description:
      'Đủ số người khác nhau báo một tài liệu có vấn đề thì tài liệu tự ẩn và người duyệt được báo (1–20). Một báo cáo "vi phạm bản quyền" của giáo viên/nhân sự là đủ.',
    defaultValue: '3',
    optional: false,
    input: 'number',
  },
  'teaching.default_quota': {
    label: 'Định mức tiết/tuần của giáo viên',
    description: 'Số tiết/tuần chuẩn của một giáo viên (THPT thường là 17). Có thể ghi đè theo từng giáo viên ở trang Phân công giảng dạy.',
    defaultValue: '17',
    optional: false,
    input: 'number',
  },
  'timetable.frame': {
    label: 'Khung tiết học',
    description: 'Các thứ học và giờ bắt đầu/kết thúc từng tiết (chỉnh ở trang Thời khoá biểu).',
    defaultValue: JSON.stringify(defaultTimetableFrame()),
    optional: false,
    input: 'json',
  },
  'scores.formula': {
    label: 'Công thức điểm trung bình',
    description:
      'Hệ số từng loại đợt, số cột thường xuyên tối thiểu, cách tính cả năm và làm tròn. Mặc định theo Thông tư 22/2021 (chỉnh ở trang Hạn nhập và khoá sổ của Ban giám hiệu).',
    defaultValue: JSON.stringify(DEFAULT_SCORE_FORMULA),
    optional: false,
    input: 'json',
  },
  'scores.ranking': {
    label: 'Quy tắc xếp loại và tổng kết',
    description:
      'Ngưỡng xếp loại học tập, cách tính môn nhận xét và rèn luyện cả năm, số buổi nghỉ tối đa, mốc kiểm tra lại, danh hiệu. Mặc định theo Thông tư 22/2021 (chỉnh ở trang Hạn nhập và khoá sổ của Ban giám hiệu).',
    defaultValue: JSON.stringify(DEFAULT_RANKING_RULES),
    optional: false,
    input: 'json',
  },
  'report.authority_line': {
    label: 'Dòng cơ quan chủ quản (phiếu liên lạc)',
    description: 'In ở góc trên bên trái phiếu liên lạc, phía trên tên trường (vd. "SỞ GIÁO DỤC VÀ ĐÀO TẠO TP. HỒ CHÍ MINH"), tối đa 80 ký tự. Để trống thì không in.',
    defaultValue: '',
    optional: true,
    input: 'text',
  },
  'report.show_national_motto': {
    label: 'In quốc hiệu, tiêu ngữ trên phiếu liên lạc',
    description: 'In "CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM – Độc lập – Tự do – Hạnh phúc" ở góc trên bên phải phiếu liên lạc.',
    defaultValue: 'true',
    optional: false,
    input: 'toggle',
  },
  'social.enabled': {
    label: 'Đăng bài lên mạng xã hội',
    description:
      'Công tắc chung của Facebook/Zalo. Tắt thì tới giờ hẹn hệ thống không đăng (bài chuyển "Bỏ qua" kèm lý do và báo người hẹn). Mặc định tắt.',
    defaultValue: 'false',
    optional: false,
    input: 'toggle',
  },
  'social.hashtags': {
    label: 'Hashtag tự thêm cuối bài',
    description: 'Tối đa 3 hashtag, cách nhau bằng dấu cách (vd. "#THPTPhanVanHon"). Để trống thì không tự thêm.',
    defaultValue: '#THPTPhanVanHon',
    optional: true,
    input: 'text',
  },
  'social.daily_max': {
    label: 'Số bài tối đa mỗi kênh mỗi ngày',
    description: 'Quá số này thì bài tới giờ bị bỏ qua kèm lý do (1–50).',
    defaultValue: '5',
    optional: false,
    input: 'number',
  },
  'social.late_max_minutes': {
    label: 'Đăng bù tối đa sau giờ hẹn (phút)',
    description: 'Máy chủ tắt đúng lúc tới giờ thì đăng bù trong khoảng này; quá thì bỏ qua và báo người hẹn (5–1440).',
    defaultValue: '120',
    optional: false,
    input: 'number',
  },
  'social.zalo_manual': {
    label: 'Zalo bán tự động',
    description: 'Tới giờ, hệ thống nhắc người hẹn kèm chữ và ảnh đã chuẩn bị để đăng tay lên Zalo OA rồi bấm "Đã đăng".',
    defaultValue: 'true',
    optional: false,
    input: 'toggle',
  },
  'academic.graduate_lock_days': {
    label: 'Khoá tài khoản học sinh ra trường sau (ngày)',
    description: 'Sau khi chuyển năm học, học sinh ra trường vẫn đăng nhập để xem điểm của mình trong số ngày này rồi tài khoản tự khoá (0–365).',
    defaultValue: '30',
    optional: false,
    input: 'number',
  },
  'academic.elective_review_below': {
    label: 'Mốc xem lại tổ hợp khi chuyển năm (ĐTB môn lựa chọn dưới)',
    description: 'Ở bước xếp học sinh, bộ lọc "môn lựa chọn có ĐTB < mốc" giúp BGH thấy nhanh em nào cần xem lại tổ hợp (0–10, vd. 5 hoặc 5.5). Không tự chuyển em nào.',
    defaultValue: '5',
    optional: false,
    input: 'text',
  },
  // Bước 37 – lưu giữ dữ liệu: job hằng đêm xoá theo lô dữ liệu cũ hơn số ngày cấu hình. Không bao giờ xoá điểm, lịch sử
  // điểm, tổng kết, xếp lớp, chuyển lớp.
  'retention.audit_days': {
    label: 'Nhật ký hoạt động thường (ngày)',
    description: 'Xoá nhật ký hoạt động (trừ nhóm điểm, phân quyền, tài khoản) cũ hơn số ngày này. Đối chiếu quy định lưu trữ hồ sơ của trường trước khi đổi.',
    defaultValue: '730',
    optional: false,
    input: 'number',
  },
  'retention.audit_sensitive_days': {
    label: 'Nhật ký về điểm, phân quyền, tài khoản (ngày)',
    description: 'Nhật ký các thao tác điểm, đợt thi, rèn luyện, tổng kết, vai trò, tài khoản, đăng nhập được giữ lâu hơn. Đối chiếu quy định lưu trữ hồ sơ của trường trước khi đổi.',
    defaultValue: '1825',
    optional: false,
    input: 'number',
  },
  'retention.notifications_read_days': {
    label: 'Thông báo hệ thống đã đọc (ngày)',
    description: 'Xoá thông báo hệ thống (nhắc việc, có bài mới…) đã đọc quá số ngày này; thông báo chưa đọc không bị xoá. Đối chiếu quy định lưu trữ hồ sơ của trường trước khi đổi.',
    defaultValue: '365',
    optional: false,
    input: 'number',
  },
  'retention.announcement_reads_days': {
    label: 'Dấu "đã đọc" của thông báo đã hết hạn (ngày)',
    description: 'Xoá dấu đã đọc của thông báo hết hạn hiển thị quá số ngày này. Đối chiếu quy định lưu trữ hồ sơ của trường trước khi đổi.',
    defaultValue: '180',
    optional: false,
    input: 'number',
  },
  'retention.library_views_days': {
    label: 'Lượt đọc thư viện theo ngày (ngày)',
    description: 'Gộp số lượt đọc chi tiết theo ngày cũ hơn số ngày này thành một dòng cho mỗi tài liệu; tổng lượt đọc của từng tài liệu vẫn giữ. Đối chiếu quy định lưu trữ hồ sơ của trường trước khi đổi.',
    defaultValue: '365',
    optional: false,
    input: 'number',
  },
  'retention.quiz_attempts_days': {
    label: 'Lượt làm trắc nghiệm của bài đã ẩn (ngày)',
    description: 'Xoá lượt làm của bộ trắc nghiệm đã ẩn, bắt đầu cũ hơn số ngày này (không bao giờ đụng điểm học tập). Đối chiếu quy định lưu trữ hồ sơ của trường trước khi đổi.',
    defaultValue: '730',
    optional: false,
    input: 'number',
  },
  'retention.agent_actions_days': {
    label: 'Yêu cầu xác nhận của Trợ lý AI (ngày)',
    description: 'Xoá yêu cầu xác nhận hai bước của Trợ lý AI (đã xong, huỷ, hết hạn) cũ hơn số ngày này. Đối chiếu quy định lưu trữ hồ sơ của trường trước khi đổi.',
    defaultValue: '180',
    optional: false,
    input: 'number',
  },
  'retention.email_deliveries_days': {
    label: 'Nhật ký gửi email thông báo (ngày)',
    description: 'Xoá dòng nhật ký gửi email (chỉ tiêu đề đã cắt, trạng thái – không có nội dung thư) cũ hơn số ngày này.',
    defaultValue: '180',
    optional: false,
    input: 'number',
  },
  'mail.notify_enabled': {
    label: 'Gửi email thông báo',
    description: 'Tắt: không tạo thêm email thông báo nào (nhắc sự kiện, thông báo quan trọng, việc…). Email xác minh địa chỉ và quên mật khẩu vẫn gửi.',
    defaultValue: 'false',
    optional: false,
    input: 'toggle',
  },
  'mail.per_minute': {
    label: 'Số email thông báo tối đa mỗi phút',
    description: 'Gửi dần để máy chủ thư không chặn (1–600). Không vượt trần MAIL_PER_MINUTE của máy chủ.',
    defaultValue: '20',
    optional: false,
    input: 'number',
  },
  'mail.daily_max': {
    label: 'Số email thông báo tối đa mỗi ngày',
    description: 'Gmail cá nhân khoảng 500/ngày, Google Workspace khoảng 2.000/ngày. Chạm trần thì thư chờ sang ngày sau và báo quản trị. Không vượt trần MAIL_DAILY_MAX của máy chủ.',
    defaultValue: '450',
    optional: false,
    input: 'number',
  },
  'notify.quiet_start': {
    label: 'Giờ yên lặng – bắt đầu',
    description: 'Từ giờ này (giờ Việt Nam, HH:mm) email thông báo không gấp được dời tới cuối giờ yên lặng.',
    defaultValue: '21:00',
    optional: false,
    input: 'text',
  },
  'notify.quiet_end': {
    label: 'Giờ yên lặng – kết thúc',
    description: 'Hết giờ yên lặng (HH:mm). Nhắc sự kiện vẫn gửi ngay nếu dời sẽ tới sau lúc sự kiện bắt đầu − 2 giờ.',
    defaultValue: '06:00',
    optional: false,
    input: 'text',
  },
  'notify.teacher_important_per_week': {
    label: 'Số lần giáo viên được đánh dấu "quan trọng" mỗi 7 ngày',
    description: 'Dùng chung cho thông báo và sự kiện (0–50). Ban giám hiệu không bị giới hạn.',
    defaultValue: '3',
    optional: false,
    input: 'number',
  },
  'notify.event_default_offsets': {
    label: 'Mốc nhắc sự kiện mặc định (phút trước giờ bắt đầu)',
    description: 'Tối đa 2 mốc, cách nhau dấu phẩy, trong 60, 180, 1440, 2880, 10080 (vd. 1440 = trước 1 ngày). Để trống = không nhắc.',
    defaultValue: '1440',
    optional: true,
    input: 'text',
  },
  'monitor.mail_fail_rate': {
    label: 'Báo khi tỉ lệ email lỗi trong 1 giờ vượt (%)',
    description: 'Chỉ xét khi có ít nhất 10 thư trong giờ (1–100).',
    defaultValue: '20',
    optional: false,
    input: 'number',
  },
};

// GET /api/settings
export interface SettingDto {
  key: SettingKey;
  label: string;
  description: string;
  input: SettingMeta['input'];
  options?: SettingMeta['options'];
  optional: boolean;
  defaultValue: string;
  // Giá trị đang lưu; null = chưa cấu hình (đang dùng mặc định).
  value: string | null;
  updatedAt: string | null;
  updatedByName: string | null;
}

// PATCH /api/settings: chỉ gồm các khóa cần đổi; chuỗi rỗng = xóa (khóa optional)
export type UpdateSettingsRequest = Partial<Record<SettingKey, string>>;

// Tình trạng hàng đợi BullMQ (bộ lập lịch). enabled = false khi chưa cấu hình REDIS_URL.
export interface QueueStatusDto {
  enabled: boolean;
  queues: { name: string; waiting: number; delayed: number; active: number; failed: number }[];
  error?: string;
}

// ───────────────────────────── Dashboard ─────────────────────────────

// GET /api/system/dashboard: mỗi số chỉ có khi người dùng có quyền xem.
export interface DashboardDto {
  postsPendingReview?: number;
  postsScheduled?: number;
  // Người có task:read:all thấy toàn trường; task:read:own chỉ đếm việc của mình.
  tasksOverdue?: number;
  tasksOverdueScope?: 'all' | 'own';
  contactsNew?: number;
  system?: {
    uptimeSec: number;
    memoryMb: number;
    node: string;
    database: 'ok' | 'down';
    queue: QueueStatusDto;
  };
}

// Bước 37 – lưu giữ dữ liệu.
export const RETENTION_NOTE =
  'Thời hạn lưu giữ là mặc định của hệ thống: cần đối chiếu với quy định lưu trữ hồ sơ của nhà trường và cơ quan quản lý. Điểm, lịch sử điểm, kết quả tổng kết, xếp lớp và chuyển lớp không bao giờ bị xoá tự động.';
export const RETENTION_MIN_DAYS = 30;
export const RETENTION_MAX_DAYS = 3650;
// Xuất nhật ký ra CSV: tối đa một năm mỗi lần, số lần mỗi giờ.
export const AUDIT_EXPORT_MAX_DAYS = 366;
export const AUDIT_EXPORTS_PER_HOUR = 5;
export const AUDIT_EXPORT_MAX_ROWS = 200_000;

export interface RetentionPurgeResult {
  // Số dòng đã xoá theo từng loại dữ liệu.
  deleted: Record<string, number>;
  total: number;
  failed: string[]; // loại dữ liệu có câu lệnh dọn bị lỗi (đêm sau làm lại)
}

// GET /monitoring/tables: các bảng lớn nhất trong CSDL (byte gồm cả index).
export interface TableSizeDto {
  table: string;
  bytes: number;
  rows: number; // ước lượng (pg_class.reltuples)
}
