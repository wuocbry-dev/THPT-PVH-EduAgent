import {
  EVENT_REMIND_MAX,
  EVENT_REMIND_OPTIONS,
  HERO_BADGE_MAX,
  HERO_HEIGHTS,
  HERO_KINDS,
  HERO_LAYOUTS,
  HERO_OVERLAYS,
  HERO_TAGLINE_MAX,
  HERO_TEXT_BAD,
  HERO_ZOOM_MAX,
  HERO_ZOOM_MIN,
  HOME_SECTIONS,
  HOME_SECTIONS_NONE,
  MEDIA_IMAGE_MIME_TYPES,
  MEDIA_VIDEO_MIME_TYPES,
  QUIET_TIME_RE,
  readHeroFocus,
  RETENTION_MAX_DAYS,
  RETENTION_MIN_DAYS,
  SETTING_KEYS,
  type SettingKey,
} from '@pvh/shared';
import { z } from 'zod';
import { formulaSchema } from '../../scores/score-formula.js';
import { rankingRulesSchema } from '../../term-results/ranking-rules.js';
import { frameSchema } from '../../timetable/frame.js';

// Schema kiểm tra giá trị cho từng khóa cho phép (giá trị luôn lưu dạng chuỗi trong system_settings).
// Chuỗi rỗng nghĩa là xóa cấu hình, chỉ áp dụng cho khóa optional trong SETTING_META (kiểm tra ở service).
const text = (max: number) => z.string().trim().min(1, 'Không được để trống').max(max);
const optionalOr = <T extends z.ZodType<string>>(schema: T) =>
  z.union([z.literal(''), schema]);
// Số nguyên dạng chuỗi trong khoảng [min, max] (ngưỡng giám sát, bước 26).
const intIn = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d{1,6}$/,`Phải là số nguyên từ ${min} đến ${max}`)
    .refine((v) => Number(v) >= min && Number(v) <= max, `Phải từ ${min} đến ${max}`);

// Chữ trên banner: văn bản thường (không ký tự điều khiển, không < >).
const heroText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max, `Tối đa ${max} ký tự`)
    .refine((v) => !HERO_TEXT_BAD.test(v), 'Không dùng ký tự < > hay ký tự điều khiển');

// dd/mm/yyyy có thật (không nhận 31/02).
function isVnDate(text: string): boolean {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[3]), Number(m[2]) - 1, Number(m[1])));
  return d.getUTCDate() === Number(m[1]) && d.getUTCMonth() === Number(m[2]) - 1;
}

// Bước 49: tải ảnh/video từ máy lên cho banner (dung lượng kiểm ở service/MediaService).
export const siteMediaPresignSchema = z
  .object({
    mimeType: z.enum([...MEDIA_IMAGE_MIME_TYPES, ...MEDIA_VIDEO_MIME_TYPES], 'Chỉ chấp nhận ảnh JPEG, PNG, WebP, GIF hoặc video MP4, WebM'),
    size: z.number().int().positive(),
  })
  .strict();
export type SiteMediaPresignInput = z.infer<typeof siteMediaPresignSchema>;

export const settingValueSchemas: Record<SettingKey, z.ZodType<string>> = {
  'school.name': text(150),
  'school.address': text(255),
  'school.phone': optionalOr(
    z
      .string()
      .trim()
      .regex(/^[0-9+\s().-]{6,20}$/, 'Số điện thoại không hợp lệ'),
  ),
  'school.email': optionalOr(z.email('Email không hợp lệ').max(150)),
  'school.map_url': optionalOr(
    z
      .url('Liên kết không hợp lệ')
      .max(500)
      .refine((v) => v.startsWith('https://'), 'Chỉ nhận liên kết https'),
  ),
  // Mã media của ảnh banner trang chủ; service kiểm tra thêm: ảnh READY nằm trong một bài đã đăng.
  'site.hero_media_id': optionalOr(z.string().trim().regex(/^\d{1,18}$/, 'Mã ảnh không hợp lệ')),
  // Bước 49 – banner và khối trang chủ. Mã video: service kiểm thêm (READY, trong bài đã đăng, ≤ 20 MB).
  'site.hero_kind': z.enum(HERO_KINDS, 'Banner chỉ là ảnh hoặc video'),
  'site.hero_video_id': optionalOr(z.string().trim().regex(/^\d{1,18}$/, 'Mã video không hợp lệ')),
  'site.hero_layout': z.enum(HERO_LAYOUTS, 'Kiểu banner không hợp lệ'),
  'site.hero_height': z.enum(HERO_HEIGHTS, 'Chiều cao banner không hợp lệ'),
  'site.hero_overlay': z.enum(HERO_OVERLAYS, 'Độ đậm lớp phủ không hợp lệ'),
  'site.hero_focus': z
    .string()
    .trim()
    .refine((v) => readHeroFocus(v) !== null, 'Điểm lấy nét phải có dạng x,y (mỗi số từ 0 đến 100)'),
  'site.hero_zoom': intIn(HERO_ZOOM_MIN, HERO_ZOOM_MAX),
  'site.hero_badge': optionalOr(heroText(HERO_BADGE_MAX)),
  'site.hero_tagline': optionalOr(heroText(HERO_TAGLINE_MAX)),
  'site.home_sections': optionalOr(
    z
      .string()
      .trim()
      .refine((v) => {
        if (v === HOME_SECTIONS_NONE) return true;
        const parts = v.split(',');
        return new Set(parts).size === parts.length && parts.every((p) => (HOME_SECTIONS as readonly string[]).includes(p));
      }, 'Danh sách khối trang chủ không hợp lệ'),
  ),
  'report.daily_time': z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ phải có dạng HH:mm, ví dụ 17:00'),
  'backup.time': z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ phải có dạng HH:mm, ví dụ 02:00'),
  'reminder.hours_before': z
    .string()
    .regex(/^\d{1,3}$/, 'Phải là số nguyên từ 1 đến 168')
    .refine((v) => Number(v) >= 1 && Number(v) <= 168, 'Phải từ 1 đến 168 giờ'),
  'report.authority_line': z
    .string()
    .max(80, 'Tối đa 80 ký tự')
    .refine((v) => !/[<>\p{Cc}]/u.test(v), 'Không dùng ký tự < > hay ký tự điều khiển'),
  'report.show_national_motto': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'social.enabled': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'social.hashtags': z
    .string()
    .trim()
    .max(100, 'Tối đa 100 ký tự')
    .refine((v) => v === '' || /^(#[\p{L}\p{N}_]{1,40})(\s+#[\p{L}\p{N}_]{1,40}){0,2}$/u.test(v), 'Tối đa 3 hashtag dạng #TuKhoa, cách nhau bằng dấu cách'),
  'social.daily_max': z
    .string()
    .regex(/^\d{1,2}$/, 'Phải là số nguyên từ 1 đến 50')
    .refine((v) => Number(v) >= 1 && Number(v) <= 50, 'Phải từ 1 đến 50'),
  'social.late_max_minutes': z
    .string()
    .regex(/^\d{1,4}$/, 'Phải là số nguyên từ 5 đến 1440')
    .refine((v) => Number(v) >= 5 && Number(v) <= 1440, 'Phải từ 5 đến 1440 phút'),
  'social.zalo_manual': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'teaching.default_quota': z
    .string()
    .regex(/^\d{1,2}$/, 'Phải là số nguyên từ 1 đến 40')
    .refine((v) => Number(v) >= 1 && Number(v) <= 40, 'Phải từ 1 đến 40 tiết'),
  'timetable.frame': z.string().refine((v) => {
    try {
      return frameSchema.safeParse(JSON.parse(v)).success;
    } catch {
      return false;
    }
  }, 'Khung tiết không hợp lệ (dạng JSON gồm days và periods)'),
  'telegram.review_notify': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'telegram.admin_alerts': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'monitor.error_spike': intIn(1, 1000),
  'monitor.job_failures': intIn(1, 100),
  'monitor.login_failures': intIn(3, 1000),
  'monitor.r2_quota_gb': intIn(1, 100_000),
  'monitor.r2_warn_percent': intIn(1, 100),
  'agent.enabled': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'agent.sensitive_tools': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'telegram.bot_enabled': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'agent.daily_per_user': intIn(1, 10_000),
  'agent.daily_total': intIn(1, 1_000_000),
  'agent.daily_cost_usd': z
    .string()
    .trim()
    .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Số tiền USD, ví dụ 5 hoặc 2.5 (tối đa 2 chữ số thập phân)')
    .refine((v) => Number(v) > 0, 'Phải lớn hơn 0'),
  'agent.hourly_alert': intIn(1, 10_000),
  'agent.proactive_daily_cost_usd': z
    .string()
    .trim()
    .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Số tiền USD, ví dụ 1 hoặc 0.5 (tối đa 2 chữ số thập phân)')
    .refine((v) => Number(v) > 0, 'Phải lớn hơn 0'),
  'agent.plan_max_steps': z
    .string()
    .regex(/^\d{1,2}$/, 'Phải là số nguyên từ 1 đến 20')
    .refine((v) => Number(v) >= 1 && Number(v) <= 20, 'Phải là số nguyên từ 1 đến 20'),
  'agent.students_enabled': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'agent.student_daily_per_user': intIn(1, 1000),
  'agent.student_daily_cost_usd': z
    .string()
    .trim()
    .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Số tiền USD, ví dụ 2 hoặc 1.5 (tối đa 2 chữ số thập phân)')
    .refine((v) => Number(v) > 0, 'Phải lớn hơn 0'),
  'agent.public_enabled': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'agent.public_hourly_per_ip': intIn(1, 1000),
  'agent.public_daily_cost_usd': z
    .string()
    .trim()
    .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Số tiền USD, ví dụ 1 hoặc 0.5 (tối đa 2 chữ số thập phân)')
    .refine((v) => Number(v) > 0, 'Phải lớn hơn 0'),
  'agent.library_scout_daily_cost_usd': z
    .string()
    .trim()
    .regex(/^\d{1,4}(\.\d{1,2})?$/, 'Số tiền USD, ví dụ 1 hoặc 0.5 (tối đa 2 chữ số thập phân)')
    .refine((v) => Number(v) > 0, 'Phải lớn hơn 0'),
  'agent.monthly_budget_usd': optionalOr(
    z
      .string()
      .trim()
      .regex(/^\d{1,5}(\.\d{1,2})?$/, 'Số tiền USD, ví dụ 50 hoặc 49.5 (tối đa 2 chữ số thập phân)')
      .refine((v) => Number(v) > 0, 'Phải lớn hơn 0'),
  ),
  'library.scout_enabled': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'library.scout_daily_max': intIn(1, 10),
  'library.scout_auto_schedule': z.enum(['daily', 'twice_weekly', 'off'], { error: 'Chỉ nhận daily, twice_weekly hoặc off' }),
  'library.scout_manual_daily_max': intIn(1, 20),
  'library.scout_manual_per_user': intIn(1, 10),
  'library.scout_time': z.string().trim().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ dạng HH:mm (00:00–23:59)'),
  'library.report_hide_threshold': intIn(1, 20),
  'agent.routines_per_user': z
    .string()
    .regex(/^\d{1,2}$/, 'Phải là số nguyên từ 0 đến 50')
    .refine((v) => Number(v) <= 50, 'Phải từ 0 đến 50'),
  'agent.brief_holidays': optionalOr(
    z
      .string()
      .trim()
      .max(2000)
      .refine((v) => v.split(',').every((d) => isVnDate(d.trim())), 'Mỗi ngày có dạng dd/mm/yyyy, cách nhau bằng dấu phẩy'),
  ),
  'scores.formula': z.string().refine((v) => {
    try {
      return formulaSchema.safeParse(JSON.parse(v)).success;
    } catch {
      return false;
    }
  }, 'Công thức điểm không hợp lệ (JSON gồm weights, regularMin, regularMinOther, yearWeights, decimals)'),
  'scores.ranking': z.string().refine((v) => {
    try {
      return rankingRulesSchema.safeParse(JSON.parse(v)).success;
    } catch {
      return false;
    }
  }, 'Quy tắc xếp loại không hợp lệ (JSON gồm comment, learning, conductYear, maxAbsences, retestBelow, excellent)'),
  'academic.graduate_lock_days': z
    .string()
    .regex(/^\d{1,3}$/, 'Phải là số nguyên từ 0 đến 365')
    .refine((v) => Number(v) <= 365, 'Phải từ 0 đến 365 ngày'),
  'academic.elective_review_below': z
    .string()
    .regex(/^\d{1,2}([.,]\d{1,2})?$/, 'Phải là số từ 0 đến 10, vd. 5 hoặc 5.5')
    .refine((v) => Number(v.replace(',', '.')) <= 10, 'Phải từ 0 đến 10'),
  'retention.audit_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  'retention.audit_sensitive_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  'retention.notifications_read_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  'retention.announcement_reads_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  'retention.library_views_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  'retention.quiz_attempts_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  'retention.agent_actions_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  // Bước 43: email thông báo.
  'retention.email_deliveries_days': z
    .string()
    .regex(/^\d{2,4}$/, `Phải là số ngày từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS}`)
    .refine((v) => Number(v) >= RETENTION_MIN_DAYS && Number(v) <= RETENTION_MAX_DAYS, `Phải từ ${RETENTION_MIN_DAYS} đến ${RETENTION_MAX_DAYS} ngày`),
  'mail.notify_enabled': z.enum(['true', 'false'], { error: 'Chỉ nhận true hoặc false' }),
  'mail.per_minute': intIn(1, 600),
  'mail.daily_max': intIn(1, 100_000),
  'notify.quiet_start': z.string().trim().regex(QUIET_TIME_RE, 'Giờ dạng HH:mm (00:00–23:59)'),
  'notify.quiet_end': z.string().trim().regex(QUIET_TIME_RE, 'Giờ dạng HH:mm (00:00–23:59)'),
  'notify.teacher_important_per_week': intIn(0, 50),
  'notify.event_default_offsets': optionalOr(
    z
      .string()
      .trim()
      .refine((v) => {
        const parts = v.split(',').map((x) => x.trim());
        return parts.length <= EVENT_REMIND_MAX && new Set(parts).size === parts.length && parts.every((p) => (EVENT_REMIND_OPTIONS as readonly number[]).includes(Number(p)));
      }, 'Tối đa 2 mốc trong 60, 180, 1440, 2880, 10080, cách nhau dấu phẩy'),
  ),
  'monitor.mail_fail_rate': intIn(1, 100),
};

// Chỉ nhận các khóa trong danh sách cho phép: khóa lạ (kể cả tên giống bí mật như
// "anthropic.api_key") bị từ chối, không bị bỏ qua âm thầm.
export const updateSettingsSchema = z
  .strictObject(
    Object.fromEntries(
      SETTING_KEYS.map((key) => [key, settingValueSchemas[key].optional()]),
    ) as Record<SettingKey, z.ZodOptional<z.ZodType<string>>>,
  )
  .refine((v) => Object.keys(v).length > 0, {
    message: 'Chưa có giá trị nào để cập nhật',
  });
export type UpdateSettingsInput = z.infer<typeof updateSettingsSchema>;
