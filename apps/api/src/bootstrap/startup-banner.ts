import { ConfigService } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { DevLogger } from '../common/logging/dev-logger.js';
import { colorEnabled, describeDatabaseUrl, describeRedisUrl, formatStartupBanner, painter } from '../common/logging/log-format.js';
import { sanitizeErrorMessage } from '../common/utils/sanitize-error.js';
import type { Env } from '../config/env.validation.js';
import { PrismaService } from '../infrastructure/database/prisma.service.js';
import { RedisService } from '../infrastructure/queue/redis.service.js';

const CHECK_TIMEOUT_MS = 2000;

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return Promise.race([promise, new Promise<T>((_, reject) => setTimeout(() => reject(new Error(`quá ${ms}ms không phản hồi`)), ms).unref())]);
}

async function probe(check: () => Promise<unknown>): Promise<{ ok: boolean; error?: string }> {
  try {
    await withTimeout(check(), CHECK_TIMEOUT_MS);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: sanitizeErrorMessage(err instanceof Error ? err.message : String(err)) };
  }
}

// Một khối thông tin khi API dev khởi động xong (thay cho hàng trăm dòng InstanceLoader/RouterExplorer của Nest):
// địa chỉ, môi trường, kết nối PostgreSQL/Redis, chế độ bot Telegram, kho lưu trữ. Không in tài khoản, mật khẩu hay token.
export async function printStartupBanner(app: NestExpressApplication, logger: DevLogger): Promise<void> {
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  const get = <K extends keyof Env>(key: K) => config.get(key, { infer: true }) as Env[K];
  const prisma = app.get(PrismaService, { strict: false });
  const redis = app.get(RedisService, { strict: false });

  const [pg, rd] = await Promise.all([
    probe(() => prisma.$queryRaw`SELECT 1`),
    redis.client ? probe(() => redis.client!.ping()) : Promise.resolve(null),
  ]);
  const token = get('TELEGRAM_BOT_TOKEN');
  const mode = get('TELEGRAM_MODE');
  const storage = get('STORAGE_DRIVER');
  // Bước 46: model của trợ lý thư viện chỉ hiện khi khác AGENT_MODEL (tên model không phải bí mật).
  const scoutModel = get('LIBRARY_SCOUT_MODEL');
  const scoutLine = scoutModel && scoutModel !== get('AGENT_MODEL') ? [`trợ lý thư viện ${scoutModel}`] : [];

  logger.print(
    formatStartupBanner(
      {
        seconds: process.uptime(), // tính cả lúc nạp module, không chỉ từ khi tạo ứng dụng
        url: `http://localhost:${get('API_PORT')}/api`,
        routes: logger.routes,
        env: get('NODE_ENV'),
        logLevel: get('LOG_LEVEL'),
        access: get('LOG_ACCESS'),
        slowMs: get('LOG_SLOW_MS'),
        postgres: { ok: pg.ok, detail: `${describeDatabaseUrl(get('DATABASE_URL'))}${pg.error ? ` – ${pg.error}` : ''}` },
        redis: {
          ok: rd ? rd.ok : null,
          detail: `${describeRedisUrl(get('REDIS_URL'))}${rd?.error ? ` – ${rd.error}` : rd ? '' : ' – không có hàng đợi, lịch, giới hạn tần suất'}`,
        },
        telegram: !token || mode === 'off' ? `tắt${token ? ' (TELEGRAM_MODE=off)' : ' (chưa đặt TELEGRAM_BOT_TOKEN)'}` : mode,
        storage: storage === 'r2' ? 'Cloudflare R2' : `thư mục máy (${get('UPLOAD_DIR')})`,
        extras: [
          `email ${get('MAIL_DRIVER')}`,
          `sao lưu ${get('BACKUP_ENABLED') ? 'bật' : 'tắt'}`,
          `giám sát ${get('MONITORING_ENABLED') ? 'bật' : 'tắt'}`,
          ...scoutLine,
        ],
      },
      painter(colorEnabled(process.env, process.stdout.isTTY)),
    ),
  );
}
