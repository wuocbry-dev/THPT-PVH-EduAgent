import 'dotenv/config';
import { defineConfig } from 'vitest/config';
import { e2eDatabaseProblem } from './test/test-database.js';

// Bộ đánh giá Trợ lý AI (bước 38, `pnpm --filter api agent:eval`): gọi Claude THẬT, chỉ trên CSDL test đã dựng sẵn
// (không DROP/CREATE, không seed lại). Không bao giờ chạy trong `pnpm test`.
const problem = e2eDatabaseProblem(process.env.DATABASE_URL_TEST, process.env.DATABASE_URL);
if (problem) {
  throw new Error(`Không chạy bộ đánh giá: ${problem}`);
}

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    globals: true,
    root: './',
    include: ['scripts/agent-eval.ts'],
    fileParallelism: false,
    testTimeout: 180_000,
    hookTimeout: 60_000,
    env: {
      DATABASE_URL: process.env.DATABASE_URL_TEST!,
      // Không gửi gì ra ngoài (không Telegram, không email, không job theo lịch), kho tệp cục bộ của test.
      STORAGE_DRIVER: 'local',
      UPLOAD_DIR: 'uploads-test',
      PRIVATE_UPLOAD_DIR: 'uploads-private-test',
      MAIL_DRIVER: 'memory',
      TELEGRAM_MODE: 'off',
      TELEGRAM_AUTO_NOTIFY: 'false',
      MONITORING_ENABLED: 'false',
      AGENT_PROACTIVE_ENABLED: 'false',
      BACKUP_ENABLED: 'false',
      BULLMQ_PREFIX: `pvh-agent-eval-${Date.now()}`,
      LOG_LEVEL: 'warn',
    },
  },
});
