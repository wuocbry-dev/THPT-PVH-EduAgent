import 'dotenv/config';
import { defineConfig } from 'vitest/config';
import { e2eDatabaseProblem } from './test/test-database.js';

// e2e chỉ chạy trên CSDL riêng (DATABASE_URL_TEST, tên kết thúc bằng _test), không bao giờ chạm CSDL dev:
// từ chối chạy nếu thiếu, trùng DATABASE_URL hoặc sai tên. global-setup.ts dựng lại CSDL này từ đầu mỗi lượt.
const problem = e2eDatabaseProblem(process.env.DATABASE_URL_TEST, process.env.DATABASE_URL);
if (problem) {
  throw new Error(`Không chạy e2e: ${problem}`);
}
const databaseUrl = process.env.DATABASE_URL_TEST!;
// Giữ địa chỉ CSDL dev để global-setup so sánh lần nữa trước khi DROP; cờ cho phép xoá CSDL test chỉ đặt ở đây.
process.env.E2E_DEV_DATABASE_URL = process.env.DATABASE_URL ?? '';
process.env.E2E_ALLOW_DB_RESET = '1';
// Gán ngay trong tiến trình chính để global-setup (dựng CSDL, migrate, seed) và mọi worker đều dùng CSDL test.
process.env.DATABASE_URL = databaseUrl;

// Mỗi lần chạy e2e dùng một tiền tố khóa BullMQ/Redis riêng: không đụng hàng đợi, bộ đếm tần suất của API đang chạy
// trên máy dev (worker bên đó sẽ không nhặt job của test) và được dọn sạch khi chạy xong (test/global-setup.ts).
// E2E_SHARD: chạy song song nhiều phần (`--shard`), mỗi phần một DATABASE_URL_TEST, tiền tố khóa và thư mục tệp riêng.
const shard = process.env.E2E_SHARD ? `-${process.env.E2E_SHARD}` : '';
const prefix = `pvh-test-${Date.now()}${shard}`;
process.env.UPLOAD_DIR = `uploads-test${shard}`;
process.env.PRIVATE_UPLOAD_DIR = `uploads-private-test${shard}`;
process.env.BULLMQ_PREFIX = prefix;

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['**/*.e2e-spec.ts'],
    // Bot Telegram trong e2e: token giả, chế độ webhook không đăng ký URL → không bao giờ gọi Telegram thật
    // (kể cả khi .env của máy dev có token và đang polling); test chặn mọi lệnh gọi Bot API (telegram.e2e-spec.ts).
    env: {
      DATABASE_URL: databaseUrl,
      BULLMQ_PREFIX: prefix,
      // e2e không bao giờ gọi Cloudflare R2 thật (kể cả khi .env của máy dev đặt STORAGE_DRIVER=r2), và ghi file vào
      // thư mục riêng (không lẫn với ảnh tải lên khi dùng thử trên máy dev).
      STORAGE_DRIVER: 'local',
      UPLOAD_DIR: process.env.UPLOAD_DIR,
      PRIVATE_UPLOAD_DIR: process.env.PRIVATE_UPLOAD_DIR,
      TELEGRAM_BOT_TOKEN: '123456789:pvh-e2e-fake-token',
      TELEGRAM_MODE: 'webhook',
      TELEGRAM_WEBHOOK_SECRET: 'pvh-e2e-webhook-secret',
      TELEGRAM_WEBHOOK_URL: '',
      TELEGRAM_AUTO_NOTIFY: 'false',
      // Không chạy job giám sát định kỳ (không ghi system_health_checks, không gửi cảnh báo); test gọi service trực tiếp.
      MONITORING_ENABLED: 'false',
      // Bước 38: không lịch bản tin/tác vụ định kỳ, không worker hàng đợi agent; test gọi BriefService/RoutineRunner trực tiếp.
      AGENT_PROACTIVE_ENABLED: 'false',
      // Test đăng nhập dồn dập từ một IP; throttle.e2e-spec.ts bật lại để kiểm tra riêng.
      THROTTLE_DISABLED: 'true',
      // Sao lưu (bước 32): không đăng ký lịch hằng đêm; khoá mã hoá giả cố định (không bao giờ dùng khoá thật của máy dev).
      // pg_dump lấy theo PG_DUMP_PATH của máy (nếu có) và chỉ dump CSDL test.
      BACKUP_ENABLED: 'false',
      // Email chỉ giữ trong bộ nhớ (MailService.sent), không bao giờ gọi SMTP thật hay ghi ra thư mục.
      MAIL_DRIVER: 'memory',
      // Bước 44: trợ lý tìm tài liệu chỉ tải từ máy chủ giả ở 127.0.0.1 (không bao giờ ra Internet), không tìm kiếm web.
      LIBRARY_FETCH_TEST_LOOPBACK: 'true',
      LIBRARY_SCOUT_WEB_SEARCH: 'false',
      // Bước 46: trần mỗi lượt cố định cho test (không phụ thuộc .env của máy dev).
      LIBRARY_SCOUT_RUN_BUDGET_USD: '1',
      BACKUP_ENCRYPTION_KEY: Buffer.alloc(32, 7).toString('base64'),
      // Bước 54: mạng xã hội không bao giờ gọi Facebook thật; khoá mã hoá giả cố định.
      SOCIAL_DRIVER: 'memory',
      SOCIAL_TOKEN_KEY: Buffer.alloc(32, 9).toString('base64'),
    },
    globalSetup: ['./test/global-setup.ts'],
    // Xoá bộ đếm tần suất trong Redis trước mỗi file để không phụ thuộc thứ tự chạy các file.
    setupFiles: ['./test/setup-e2e.ts'],
    // Các file dùng chung một CSDL và tài khoản seed (có test tạm đổi mật khẩu, quyền vai trò) nên chạy tuần tự.
    fileParallelism: false,
    // Dựng lại CSDL test (migrate + seed) mất vài chục giây.
    hookTimeout: 180_000,
  },
});
