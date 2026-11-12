import { ConsoleLogger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module.js';
import { configureApp } from './bootstrap/configure-app.js';
import { printStartupBanner } from './bootstrap/startup-banner.js';
import { DevLogger } from './common/logging/dev-logger.js';
import { colorEnabled, describeError, painter } from './common/logging/log-format.js';
import { logEnvSchema, type Env } from './config/env.validation.js';

async function bootstrap() {
  const production = process.env.NODE_ENV === 'production';
  // Dev: dòng log gọn (giờ VN, mức có màu, lọc theo LOG_LEVEL, không in từng route). Biến LOG_* sai thì dùng mặc định ở
  // đây; validateEnv sẽ báo lỗi rõ ngay sau đó.
  const logEnv = logEnvSchema.safeParse(process.env);
  const devLogger = production
    ? null
    : new DevLogger({ level: logEnv.success ? logEnv.data.LOG_LEVEL : 'log', paint: painter(colorEnabled(process.env, process.stdout.isTTY)) });

  if (devLogger) {
    // Lỗi không bắt được: in một khối gọn (tiêu đề đỏ + stack đã cắt) rồi dừng với mã 1 như mặc định của Node, thay cho bản
    // in dài của Node (kèm cả dòng mã thư viện đã nén). Chỉ ở dev; nest --watch chạy lại khi lưu file.
    const crash = (error: unknown, kind: string) => {
      devLogger.fatal(`✖ Lỗi không bắt được (${kind}) — ${describeError(error)}`, error instanceof Error ? error.stack : undefined, 'Process');
      devLogger.print('API đã dừng. Sửa lỗi rồi lưu file để nest --watch chạy lại.');
      process.exit(1);
    };
    process.on('uncaughtException', (error) => crash(error, 'exception'));
    process.on('unhandledRejection', (reason) => crash(reason, 'promise bị từ chối'));
  }

  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Production: log JSON (mỗi dòng một đối tượng) để công cụ thu log đọc được; dev: DevLogger.
    logger: production ? new ConsoleLogger({ json: true, colors: false }) : devLogger!,
    // Body parser được đặt lại trong configureApp để có giới hạn kích thước.
    bodyParser: false,
  });
  const config = app.get<ConfigService<Env, true>>(ConfigService);
  // .env đã được ConfigModule nạp và kiểm tra: dùng LOG_LEVEL chính thức từ đây.
  devLogger?.setLevel(config.get('LOG_LEVEL', { infer: true }));

  app.setGlobalPrefix('api');
  configureApp(app);
  app.enableShutdownHooks();

  await app.listen(config.get('API_PORT', { infer: true }));
  if (devLogger) await printStartupBanner(app, devLogger);
}

await bootstrap();
