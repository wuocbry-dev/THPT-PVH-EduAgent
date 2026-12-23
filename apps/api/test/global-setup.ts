import 'dotenv/config';
import { execSync } from 'node:child_process';
import { rmSync } from 'node:fs';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import pg from 'pg';
import { parseRedisUrl } from '../src/infrastructure/queue/queue.service.js';
import { QUEUE_NAMES } from '../src/infrastructure/queue/queue.constants.js';
import { databaseName, dbResetProblem } from './test-database.js';

// Trước khi chạy: dựng lại CSDL test từ đầu để mỗi lượt là trạng thái sạch, không phụ thuộc lượt trước và không bao giờ
// đụng CSDL dev. Cách làm: DROP + CREATE CSDL test qua kết nối pg (sau khi qua mọi chốt chặn của dbResetProblem), rồi
// `prisma migrate deploy` và seed gốc. Không dùng `prisma migrate reset`.
export default async function setup() {
  const url = process.env.DATABASE_URL_TEST;
  const problem =
    dbResetProblem(url, process.env.E2E_DEV_DATABASE_URL, process.env.E2E_ALLOW_DB_RESET) ??
    (process.env.DATABASE_URL !== url ? 'DATABASE_URL của lượt chạy chưa trỏ tới CSDL test.' : null);
  if (problem) throw new Error(`Không dựng lại CSDL test, không xoá gì: ${problem}`);

  const started = Date.now();
  await recreateDatabase(url!);
  const env = { ...process.env, DATABASE_URL: url };
  execSync('pnpm exec prisma migrate deploy', { env, stdio: 'pipe' });
  execSync('pnpm exec prisma db seed', { env, stdio: 'pipe' });
  // Thư mục file tải lên của e2e (UPLOAD_DIR/PRIVATE_UPLOAD_DIR ép ở vitest.config.e2e.ts) cũng bắt đầu rỗng.
  for (const dir of [process.env.UPLOAD_DIR, process.env.PRIVATE_UPLOAD_DIR]) {
    if (dir && /^uploads-(private-)?test(-\w+)?$/.test(dir)) rmSync(dir, { recursive: true, force: true });
  }
  console.log(`CSDL test ${databaseName(url!)} đã dựng lại (migrate deploy + seed) trong ${((Date.now() - started) / 1000).toFixed(1)} giây.`);

  // Chạy xong e2e thì xóa sạch các hàng đợi và khóa (OTP Telegram, bộ đếm tần suất) mang tiền tố riêng
  // của lần chạy này khỏi Redis.
  return async () => {
    const redisUrl = process.env.REDIS_URL;
    const prefix = process.env.BULLMQ_PREFIX;
    if (!redisUrl || !prefix?.startsWith('pvh-test-')) return;
    for (const name of QUEUE_NAMES) {
      const queue = new Queue(name, { connection: parseRedisUrl(redisUrl), prefix });
      try {
        await queue.obliterate({ force: true });
      } finally {
        await queue.close();
      }
    }
    const redis = new Redis(parseRedisUrl(redisUrl) as object);
    try {
      const keys = await redis.keys(`${prefix}:*`);
      if (keys.length) await redis.del(...keys);
    } finally {
      redis.disconnect();
    }
  };
}

// Xoá (nếu có) rồi tạo lại CSDL test, kết nối qua CSDL "postgres" bằng cùng tài khoản.
// Chỉ gọi sau khi dbResetProblem đã cho phép. Không có quyền CREATEDB thì hướng dẫn tạo tay.
async function recreateDatabase(url: string): Promise<void> {
  const name = databaseName(url)!;
  const quoted = `"${name.replace(/"/g, '""')}"`;
  const admin = new URL(url);
  admin.pathname = '/postgres';
  admin.search = '';
  const client = new pg.Client({ connectionString: admin.toString() });
  await client.connect();
  try {
    await client.query(`drop database if exists ${quoted} with (force)`);
    try {
      await client.query(`create database ${quoted}`);
    } catch (err) {
      throw new Error(
        `Không tạo được CSDL test "${name}" (${String(err)}). Tài khoản cần quyền CREATEDB, hoặc nhờ quản trị PostgreSQL cấp: ` +
          `ALTER ROLE <tài khoản> CREATEDB;`,
      );
    }
  } finally {
    await client.end();
  }
}
