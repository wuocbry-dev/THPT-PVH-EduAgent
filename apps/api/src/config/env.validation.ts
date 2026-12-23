import { z } from 'zod';
import { ACCESS_MODES, LOG_LEVELS } from '../common/logging/log-format.js';

// Biến để trống trong .env (vd. `ANTHROPIC_API_KEY=`) được coi như chưa đặt.
const optional = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

// Log khi chạy dev (chỉ áp dụng khi NODE_ENV khác production; production giữ log JSON). Tách riêng để main.ts đọc được
// trước khi tạo ứng dụng (logger phải có từ lúc khởi động).
export const logEnvSchema = z.object({
  // Mức log: error < warn < log < debug. ERROR luôn in.
  LOG_LEVEL: z.preprocess((v) => (v === '' ? undefined : v), z.enum(LOG_LEVELS).default('log')),
  // Nhật ký truy cập: all = mọi request; problems = chỉ 4xx/5xx và request chậm; off = tắt.
  LOG_ACCESS: z.preprocess((v) => (v === '' ? undefined : v), z.enum(ACCESS_MODES).default('all')),
  // Request chậm hơn ngưỡng này (ms) được in kèm nhãn SLOW ở mức WARN.
  LOG_SLOW_MS: z.preprocess((v) => (v === '' ? undefined : v), z.coerce.number().int().positive().default(1000)),
});
export type LogEnv = z.infer<typeof logEnvSchema>;

const envSchema = z
  .object({
  ...logEnvSchema.shape,
  NODE_ENV: z
    .enum(['development', 'production', 'test'])
    .default('development'),
  API_PORT: z.coerce.number().int().default(4000),
  WEB_ORIGIN: z.url().default('http://localhost:3000'),
  // Nguồn web khác được gọi API kèm cookie (CORS + chống CSRF theo Origin), vd. địa chỉ dev tunnel khi mở web ra ngoài
  // qua một cổng. Danh sách URL phân cách bằng dấu phẩy. Liên kết trong email/Telegram vẫn dùng WEB_ORIGIN.
  WEB_EXTRA_ORIGINS: z.preprocess(
    (v) => (typeof v === 'string' ? v.split(',').map((s) => s.trim()).filter(Boolean) : []),
    z.array(z.url('WEB_EXTRA_ORIGINS phải là các URL phân cách bằng dấu phẩy')),
  ),
  // Bước 10 – bảo mật HTTP. TRUST_PROXY: số lớp reverse proxy đứng trước API (vd. 1 khi sau nginx) để req.ip
  // là IP thật của client; false = không tin header X-Forwarded-For; loopback = chỉ tin các proxy chạy trong máy
  // (vd. web Next chuyển tiếp /api, cổng chuyển tiếp của dev tunnel).
  TRUST_PROXY: z.preprocess(
    (v) => (v === '' || v === undefined ? 'false' : v),
    z
      .string()
      .regex(/^(true|false|loopback|\d+)$/, 'Phải là true, false, loopback hoặc số lớp proxy')
      .transform((v) => (v === 'true' ? true : v === 'false' ? false : v === 'loopback' ? v : Number(v))),
  ),
  // Kích thước tối đa của body JSON/form (ảnh tải lên có giới hạn riêng 5 MB).
  BODY_LIMIT: z.string().trim().regex(/^\d+(kb|mb)$/i, 'Dạng 1mb hoặc 512kb').default('1mb'),
  // Hạn mức mặc định cho mọi route: THROTTLE_LIMIT lượt / THROTTLE_TTL_SEC giây mỗi tài khoản (hoặc IP nếu chưa đăng nhập).
  THROTTLE_LIMIT: z.coerce.number().int().positive().default(300),
  THROTTLE_TTL_SEC: z.coerce.number().int().positive().default(60),
  // Tắt hẳn @nestjs/throttler (chỉ dùng cho e2e, vì test đăng nhập dồn dập từ một IP). Production phải để false.
  THROTTLE_DISABLED: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(false)),

  // F10 – xác thực JWT. Bí mật ký access token và token đặt lại mật khẩu.
  JWT_ACCESS_SECRET: z
    .string()
    .min(32, 'Cần ít nhất 32 ký tự (vd. openssl rand -hex 32)'),
  // Cho phép chọn tài khoản qua header x-dev-user-email (chỉ khi NODE_ENV=development).
  DEV_AUTH: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.stringbool().default(false),
  ),

  // AI Agent (Claude Agent SDK). Không bắt buộc lúc khởi động để các phân hệ
  // khác vẫn chạy được; endpoint agent sẽ trả 503 nếu thiếu cả key lẫn token.
  // Key Anthropic (gửi qua header x-api-key).
  ANTHROPIC_API_KEY: optional(z.string().trim()),
  // Token của gateway bên thứ 3 (gửi qua header Authorization: Bearer). Nếu đặt
  // biến này thì ANTHROPIC_API_KEY bị bỏ qua.
  ANTHROPIC_AUTH_TOKEN: optional(z.string().trim()),
  // Endpoint của nhà cung cấp key bên thứ 3; bỏ trống để gọi thẳng api.anthropic.com.
  ANTHROPIC_BASE_URL: optional(z.url()),
  AGENT_MODEL: z.string().default('claude-sonnet-4-6'),
  // Model nhỏ Claude Code dùng cho tác vụ phụ; đặt khi gateway không có model mặc định.
  AGENT_SMALL_MODEL: optional(z.string().trim()),
  AGENT_API_TIMEOUT_MS: z.coerce.number().int().positive().default(600_000),
  AGENT_MAX_TURNS: z.coerce.number().int().positive().default(8),
  AGENT_MAX_BUDGET_USD: z.coerce.number().positive().default(0.5),
  // Bước 42: thời gian tối đa của một lượt trả lời theo luồng (chữ chạy); quá thì dừng lượt, chi phí ước tính vẫn tính.
  AGENT_STREAM_TIMEOUT_SEC: z.coerce.number().int().min(10).max(1800).default(180),

  // F01–F07 – bí mật dùng chung với web để API báo web làm mới cache khi đăng/gỡ bài
  // (phải trùng REVALIDATE_SECRET của apps/web). Bỏ trống = không gọi web.
  REVALIDATE_SECRET: optional(z.string().min(16)),
  // Địa chỉ API dùng để gọi web khi khác WEB_ORIGIN (vd. http://web:3000 trong Docker). Bỏ trống = WEB_ORIGIN.
  WEB_INTERNAL_URL: optional(z.url()),

  // F13 – nơi lưu ảnh/video tải lên. local: thư mục UPLOAD_DIR (dev, e2e); r2: Cloudflare R2 (API tương thích S3).
  STORAGE_DRIVER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['local', 'r2']).default('local')),
  // Thư mục lưu file của driver local (tương đối so với thư mục chạy API, hoặc đường dẫn tuyệt đối).
  UPLOAD_DIR: z.string().trim().min(1).default('uploads'),
  // Địa chỉ công khai của API (vd. https://api.pvh.edu.vn); dùng để nhận diện ảnh/video của hệ thống trong nội dung bài.
  // Bỏ trống = http://localhost:<API_PORT>.
  API_PUBLIC_URL: optional(z.url()),
  // Bắt buộc đủ khi STORAGE_DRIVER=r2. R2_PUBLIC_BASE_URL: địa chỉ công khai của bucket, không có dấu / cuối.
  R2_ACCOUNT_ID: optional(z.string().trim().regex(/^[0-9a-f]{32}$/i, 'Account ID gồm 32 ký tự hex')),
  R2_ACCESS_KEY_ID: optional(z.string().trim()),
  R2_SECRET_ACCESS_KEY: optional(z.string().trim()),
  R2_BUCKET: optional(z.string().trim()),
  R2_PUBLIC_BASE_URL: optional(z.url().transform((v) => v.replace(/\/+$/, ''))),
  // Thư viện số (bước 21): KHO RIÊNG TƯ cho file tài liệu (PDF, MP3, video) – không có địa chỉ công khai, chỉ cấp URL đọc
  // hết hạn ngắn. STORAGE_DRIVER=r2: bucket R2 thứ hai (không bật r2.dev/tên miền công khai), dùng cùng cặp khoá R2;
  // bỏ trống thì thư viện dùng thư mục PRIVATE_UPLOAD_DIR (production bắt buộc có bucket).
  R2_PRIVATE_BUCKET: optional(z.string().trim()),
  // Thư mục của kho riêng tư khi không dùng R2; phải khác UPLOAD_DIR (không được phục vụ công khai).
  PRIVATE_UPLOAD_DIR: z.string().trim().min(1).default('uploads-private'),

  DATABASE_URL: z
    .string()
    .regex(
      /^postgres(ql)?:\/\//,
      'Phải có dạng postgresql://user:pass@host:5432/db',
    ),
  // CSDL riêng của e2e (bước 32), tên phải kết thúc bằng _test; chỉ vitest.config.e2e.ts dùng. API không đọc biến này.
  DATABASE_URL_TEST: optional(z.string().regex(/^postgres(ql)?:\/\//, 'Phải có dạng postgresql://user:pass@host:5432/ten_test')),
  // Redis cho bộ lập lịch BullMQ (A05, A06, A09). Bỏ trống = tắt bộ lập lịch.
  REDIS_URL: optional(z.string()),
  // Tiền tố khóa BullMQ trong Redis; test dùng tiền tố riêng để không đụng hàng đợi của máy dev.
  BULLMQ_PREFIX: z.string().trim().min(1).default('pvh'),
  // A01–A04 – bot Telegram. Bỏ trống token = tắt bot.
  TELEGRAM_BOT_TOKEN: optional(z.string().trim()),
  // polling: dev, không cần URL public; webhook: production, Telegram gọi POST /api/telegram/webhook;
  // off: không nhận tin (vẫn gửi được thông báo).
  TELEGRAM_MODE: z.enum(['polling', 'webhook', 'off']).default('polling'),
  // Bắt buộc ở chế độ webhook: Telegram gửi lại trong header X-Telegram-Bot-Api-Secret-Token.
  TELEGRAM_WEBHOOK_SECRET: optional(
    z
      .string()
      .regex(/^[A-Za-z0-9_-]{16,256}$/, '16–256 ký tự A-Z, a-z, 0-9, _ hoặc -'),
  ),
  // Tự động gửi thông báo (notifications) qua bot khi có thông báo mới và mỗi phút. e2e đặt false để không
  // gửi thông báo của người dùng thật; test gọi flush() tường minh.
  TELEGRAM_AUTO_NOTIFY: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(true)),
  // URL public của webhook (vd. https://pvh.edu.vn/api/telegram/webhook); có thì API tự gọi setWebhook.
  TELEGRAM_WEBHOOK_URL: optional(z.url()),
  // Bước 26: job kiểm tra sức khoẻ mỗi phút, đo dung lượng R2 mỗi giờ, dọn dữ liệu giám sát cũ (cần Redis).
  // e2e đặt false để không ghi dữ liệu giám sát và không gửi cảnh báo; test gọi service tường minh.
  MONITORING_ENABLED: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(true)),
  // Bước 38: agent chủ động (bản tin sáng, tác vụ định kỳ, chẩn đoán cảnh báo) chạy theo lịch ở hàng đợi `agent` (cần Redis).
  // e2e đặt false: không đăng ký lịch, không chạy worker; chẩn đoán chạy thẳng; test gọi service tường minh.
  AGENT_PROACTIVE_ENABLED: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(true)),
  // Bước 32: sao lưu CSDL hằng đêm (giờ ở cấu hình backup.time) bằng pg_dump, mã hoá AES-256-GCM rồi đưa lên kho riêng tư.
  BACKUP_ENABLED: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(false)),
  // Khoá mã hoá bản sao lưu: 32 byte dạng base64 (openssl rand -base64 32). Chỉ để trong .env; MẤT KHOÁ LÀ MẤT BẢN SAO LƯU.
  BACKUP_ENCRYPTION_KEY: optional(
    z.string().trim().refine((v) => Buffer.from(v, 'base64').length === 32, 'Phải là 32 byte dạng base64 (openssl rand -base64 32)'),
  ),
  // Đường dẫn chương trình pg_dump (cùng phiên bản lớn với PostgreSQL), mặc định tìm trong PATH.
  PG_DUMP_PATH: z.string().trim().min(1).default('pg_dump'),
  // Bước 32: email (đặt lại mật khẩu). smtp: gửi thật (production bắt buộc); outbox: dev, ghi ra thư mục MAIL_OUTBOX_DIR;
  // memory: e2e, chỉ giữ trong bộ nhớ.
  MAIL_DRIVER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['smtp', 'outbox', 'memory']).default('outbox')),
  MAIL_HOST: optional(z.string().trim()),
  MAIL_PORT: z.coerce.number().int().positive().default(587),
  // true = TLS ngay từ đầu (cổng 465); false = STARTTLS (cổng 587).
  MAIL_SECURE: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(false)),
  MAIL_USER: optional(z.string().trim()),
  MAIL_PASSWORD: optional(z.string()),
  // Người gửi, vd. "Trường THPT Phan Văn Hớn <no-reply@pvh.edu.vn>".
  MAIL_FROM: optional(z.string().trim()),
  // Bước 43: tên người gửi (tuỳ chọn) và trần CỨNG gửi email thông báo; khoá mail.per_minute / mail.daily_max trong cấu hình
  // chỉ đặt được thấp hơn, không cao hơn.
  MAIL_FROM_NAME: optional(z.string().trim().max(80)),
  MAIL_PER_MINUTE: z.coerce.number().int().min(1).max(600).default(30),
  MAIL_DAILY_MAX: z.coerce.number().int().min(1).max(100_000).default(2000),
  MAIL_OUTBOX_DIR: z.string().trim().min(1).default('mail-outbox'),
  // Bước 44: trợ lý tìm tài liệu cho Thư viện số. Trần CỨNG số đề xuất mỗi ngày (khoá library.scout_daily_max chỉ đặt thấp
  // hơn); true = cho phép tool tìm kiếm web phía máy chủ (WebSearch, cần key/gateway hỗ trợ), false = chỉ đọc trang danh mục
  // của các nguồn. Lịch chạy hằng ngày/tuần theo AGENT_PROACTIVE_ENABLED.
  LIBRARY_SCOUT_MAX_PER_DAY: z.coerce.number().int().min(1).max(10).default(10),
  LIBRARY_SCOUT_WEB_SEARCH: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(false)),
  // Bước 45: trần CỨNG số đề xuất mỗi ngày toàn trường khi thủ thư/BGH bấm "Yêu cầu đề xuất thêm" (khoá
  // library.scout_manual_daily_max chỉ đặt thấp hơn). Riêng với LIBRARY_SCOUT_MAX_PER_DAY của lượt tự động.
  LIBRARY_SCOUT_MANUAL_MAX_PER_DAY: z.coerce.number().int().min(1).max(50).default(20),
  // Bước 46: model, effort, trần mỗi lượt RIÊNG của trợ lý tìm tài liệu (trợ lý nhân sự, Hỏi bài, Hỏi nhà trường vẫn dùng
  // AGENT_MODEL / AGENT_MAX_BUDGET_USD). Model để trống = AGENT_MODEL; gateway phải nhận đúng tên model. Trần mỗi lượt không
  // bao giờ vượt số còn lại trong ngày của agent.library_scout_daily_cost_usd.
  LIBRARY_SCOUT_MODEL: optional(z.string().trim().max(80)),
  LIBRARY_SCOUT_EFFORT: optional(z.enum(['low', 'medium', 'high'])),
  LIBRARY_SCOUT_RUN_BUDGET_USD: z.coerce.number().positive().max(20).default(1),
  // CHỈ e2e: cho tải trang từ máy chủ giả ở 127.0.0.1 (http, cổng bất kỳ). Production từ chối khởi động nếu bật.
  LIBRARY_FETCH_TEST_LOOPBACK: z.preprocess((v) => (v === '' ? undefined : v), z.stringbool().default(false)),
  // Bước 54: khoá mã hoá mã truy cập Fanpage lưu trong CSDL (AES-256-GCM), 32 byte base64 (openssl rand -base64 32).
  // Thiếu thì API vẫn chạy nhưng trang kết nối báo "Chưa cấu hình khoá mã hoá" và từ chối kết nối (503).
  SOCIAL_TOKEN_KEY: optional(
    z.string().trim().refine((v) => Buffer.from(v, 'base64').length === 32, 'Phải là 32 byte dạng base64 (openssl rand -base64 32)'),
  ),
  // live: gọi Graph API thật; memory: chỉ e2e (ghi bài vào bộ nhớ, không bao giờ gọi Facebook). Production từ chối memory.
  SOCIAL_DRIVER: z.preprocess((v) => (v === '' ? undefined : v), z.enum(['live', 'memory']).default('live')),
  })
  .superRefine((env, ctx) => {
    if (env.PRIVATE_UPLOAD_DIR === env.UPLOAD_DIR) {
      ctx.addIssue({ code: 'custom', path: ['PRIVATE_UPLOAD_DIR'], message: 'Phải khác UPLOAD_DIR (thư mục công khai)' });
    }
    if (env.R2_PRIVATE_BUCKET && env.R2_PRIVATE_BUCKET === env.R2_BUCKET) {
      ctx.addIssue({ code: 'custom', path: ['R2_PRIVATE_BUCKET'], message: 'Phải là bucket khác R2_BUCKET (bucket công khai)' });
    }
    if (env.BACKUP_ENABLED && !env.BACKUP_ENCRYPTION_KEY) {
      ctx.addIssue({ code: 'custom', path: ['BACKUP_ENCRYPTION_KEY'], message: 'Cần có khi BACKUP_ENABLED=true (openssl rand -base64 32)' });
    }
    if (env.MAIL_DRIVER === 'smtp') {
      for (const key of ['MAIL_HOST', 'MAIL_FROM'] as const) {
        if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: 'Cần có khi MAIL_DRIVER=smtp' });
      }
    }
    if (env.STORAGE_DRIVER !== 'r2') return;
    for (const key of ['R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY', 'R2_BUCKET', 'R2_PUBLIC_BASE_URL'] as const) {
      if (!env[key]) ctx.addIssue({ code: 'custom', path: [key], message: `Cần có khi STORAGE_DRIVER=r2` });
    }
  });

export type Env = z.infer<typeof envSchema>;

export function validateEnv(config: Record<string, unknown>): Env {
  const parsed = envSchema.safeParse(config);
  if (!parsed.success) {
    throw new Error(
      `File .env không hợp lệ:\n${z.prettifyError(parsed.error)}`,
    );
  }
  const problems = productionProblems(parsed.data);
  if (problems.length > 0) {
    throw new Error(`Cấu hình không an toàn:\n- ${problems.join('\n- ')}`);
  }
  return parsed.data;
}

// Các cấu hình chỉ chấp nhận khi phát triển; production gặp chúng thì từ chối khởi động thay vì chạy thiếu an toàn.
export function productionProblems(env: Env): string[] {
  const problems: string[] = [];
  if (env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_MODE === 'webhook' && !env.TELEGRAM_WEBHOOK_SECRET) {
    problems.push('TELEGRAM_MODE=webhook cần TELEGRAM_WEBHOOK_SECRET (webhook không có secret sẽ từ chối mọi request)');
  }
  if (env.NODE_ENV !== 'production') return problems;
  if (env.DEV_AUTH) problems.push('DEV_AUTH phải là false (cho phép chọn tài khoản qua header)');
  if (env.THROTTLE_DISABLED) problems.push('THROTTLE_DISABLED phải là false (đang tắt giới hạn tần suất)');
  if (env.MAIL_DRIVER !== 'smtp') problems.push('MAIL_DRIVER phải là smtp và đủ MAIL_HOST, MAIL_FROM (không thì email đặt lại mật khẩu không tới được người dùng)');
  if (!env.WEB_ORIGIN.startsWith('https://')) problems.push('WEB_ORIGIN phải là địa chỉ https:// (cookie đăng nhập đặt cờ Secure)');
  if (env.STORAGE_DRIVER === 'r2' && !env.R2_PUBLIC_BASE_URL?.startsWith('https://')) {
    problems.push('R2_PUBLIC_BASE_URL phải là địa chỉ https:// (r2.dev chỉ để dev, production dùng tên miền riêng)');
  }
  if (env.STORAGE_DRIVER === 'r2' && !env.R2_PRIVATE_BUCKET) {
    problems.push('R2_PRIVATE_BUCKET cần có: tài liệu thư viện số phải nằm trong bucket R2 riêng tư');
  }
  if (!env.REDIS_URL) problems.push('REDIS_URL cần có: giới hạn tần suất, OTP Telegram và bộ lập lịch dùng Redis');
  if (env.SOCIAL_DRIVER !== 'live') problems.push('SOCIAL_DRIVER phải là live (memory chỉ dùng cho e2e, không đăng lên Fanpage)');
  if (env.LIBRARY_FETCH_TEST_LOOPBACK) problems.push('LIBRARY_FETCH_TEST_LOOPBACK phải là false (chỉ dùng cho e2e, cho tải trang từ máy nội bộ)');
  return problems;
}
