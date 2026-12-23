// Bước 50 – bù kích thước cho ảnh đã tải lên trước khi có cột media.width/height. Chạy một lần (chạy lại nhiều lần vẫn an toàn):
//   pnpm --filter api media:dimensions --dry-run   (chỉ đếm, không ghi gì)
//   pnpm --filter api media:dimensions             (đọc phần đầu từng ảnh qua kho đang cấu hình, ghi rộng/cao)
// Chỉ ảnh READY còn thiếu kích thước, theo lô. Chỉ in số lượng: không in URL hay khoá object.
import 'dotenv/config';
import { ConfigService } from '@nestjs/config';
import { validateEnv } from '../src/config/env.validation.js';
import {
  IMAGE_SIZE_FULL_READ_MAX,
  IMAGE_SIZE_HEAD_BYTES,
  isJpeg,
  readImageSize,
} from '../src/common/utils/image-dimensions.js';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client.js';
import { createPgAdapter } from '../src/infrastructure/database/pg-adapter.js';
import { LocalStorageService } from '../src/infrastructure/storage/local-storage.service.js';
import { R2StorageService } from '../src/infrastructure/storage/r2-storage.service.js';
import type { StorageService } from '../src/infrastructure/storage/storage.service.js';

const BATCH = 100;
const dryRun = process.argv.includes('--dry-run');
const env = validateEnv(process.env);
const config = new ConfigService(env) as never;
const storage: StorageService = env.STORAGE_DRIVER === 'r2' ? new R2StorageService(config) : new LocalStorageService(config);
const prisma = new PrismaClient({ adapter: createPgAdapter(env.DATABASE_URL) });

const missingWhere: Prisma.MediaWhereInput = { fileType: { kind: 'IMAGE' }, status: 'READY', OR: [{ width: null }, { height: null }] };

async function sizeOf(key: string, size: number) {
  const head = await storage.readHead(key, Math.min(size, IMAGE_SIZE_HEAD_BYTES));
  if (!head) return null;
  const found = readImageSize(head);
  if (found || !isJpeg(head) || head.length >= size || size > IMAGE_SIZE_FULL_READ_MAX) return found;
  const full = await storage.readHead(key, size);
  return full ? readImageSize(full) : null;
}

try {
  const total = await prisma.media.count({ where: missingWhere });
  console.log(`${dryRun ? '== CHẠY THỬ (--dry-run): không ghi gì ==' : '== BÙ KÍCH THƯỚC ẢNH =='}\nẢnh còn thiếu kích thước: ${total}`);
  let done = 0;
  let failed = 0;
  let lastId = 0n;
  for (;;) {
    const rows = await prisma.media.findMany({
      where: { ...missingWhere, id: { gt: lastId } },
      orderBy: { id: 'asc' },
      take: BATCH,
      select: { id: true, storageKey: true, size: true },
    });
    if (rows.length === 0) break;
    lastId = rows[rows.length - 1]!.id;
    for (const row of rows) {
      let size: Awaited<ReturnType<typeof sizeOf>> = null;
      try {
        size = await sizeOf(row.storageKey, Number(row.size));
      } catch {
        size = null;
      }
      if (!size) {
        failed++;
        continue;
      }
      if (!dryRun) {
        await prisma.media.updateMany({ where: { id: row.id, ...missingWhere }, data: { width: size.width, height: size.height } });
      }
      done++;
    }
    console.log(`  … đã xem ${done + failed}/${total}`);
  }
  console.log(`\nKết quả: ${done} ảnh ${dryRun ? 'đọc được kích thước (sẽ ghi)' : 'đã ghi kích thước'}, ${failed} ảnh không đọc được (tệp thiếu hoặc hỏng, giữ trống).`);
  if (failed > 0) process.exitCode = 2;
} finally {
  await prisma.$disconnect();
}
