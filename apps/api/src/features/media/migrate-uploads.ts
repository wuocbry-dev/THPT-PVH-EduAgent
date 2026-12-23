import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { PrismaClient } from '../../generated/prisma/client.js';
import { STORAGE_KEY } from '../../infrastructure/storage/media-types.js';
import type { StorageService } from '../../infrastructure/storage/storage.service.js';

export interface MigrateOptions {
  prisma: PrismaClient;
  // Kho đích (R2). Chỉ cần putObject và publicUrl.
  storage: Pick<StorageService, 'putObject' | 'publicUrl' | 'head'>;
  // Thư mục uploads/ cũ.
  uploadDir: string;
  dryRun: boolean;
  log?: (message: string) => void;
}

export interface MigrateReport {
  // Số file đã (hoặc sẽ, khi --dry-run) đẩy lên kho đích.
  uploaded: number;
  // File có bản ghi media nhưng không còn trên đĩa (bỏ qua, báo để người dùng xử lý).
  missing: string[];
  // Số bài viết đã (hoặc sẽ) đổi URL trong nội dung.
  postsUpdated: number;
}

// Mọi dạng URL cũ của một file: /media/files/<khoá>, <địa chỉ API>/media/files/<khoá> (có hoặc không /api).
const oldUrlPattern = (key: string) =>
  new RegExp(`(?:https?://[^\\s"'<>]*?)?(?:/api)?/media/files/${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![0-9A-Za-z._-])`, 'g');

// Chạy một lần khi chuyển từ STORAGE_DRIVER=local sang r2; chạy lại không làm hỏng dữ liệu (file đã có trên kho
// đích được bỏ qua, URL đã đổi không bị đổi lần nữa):
// 1. Mỗi media chưa có trên kho đích: đẩy file trong uploads/ lên với đúng khoá.
// 2. Mọi bài viết: thay URL cũ (/media/files/…) của các file đó trong posts.content bằng URL mới. Ảnh đại diện và địa chỉ của
//    media không phải đổi gì: luôn suy ra từ khoá object theo kho đang dùng.
export async function migrateUploads(options: MigrateOptions): Promise<MigrateReport> {
  const { prisma, storage, dryRun } = options;
  const log = options.log ?? (() => undefined);
  const report: MigrateReport = { uploaded: 0, missing: [], postsUpdated: 0 };

  const rows = await prisma.media.findMany({ where: { status: 'READY' }, orderBy: { id: 'asc' } });
  const newUrlOf = new Map<string, string>(); // khoá → URL mới, cho các media đã/sẽ ở kho đích
  for (const media of rows) {
    if (!STORAGE_KEY.test(media.storageKey)) continue;
    const target = storage.publicUrl(media.storageKey);
    if (await storage.head(media.storageKey)) {
      newUrlOf.set(media.storageKey, target); // đã đẩy ở lần chạy trước
      continue;
    }

    let body: Buffer;
    try {
      body = await readFile(resolve(options.uploadDir, media.storageKey));
    } catch {
      report.missing.push(media.storageKey);
      log(`THIẾU  ${media.storageKey} (không có trong ${options.uploadDir})`);
      continue;
    }

    log(`${dryRun ? 'SẼ ĐẨY' : 'ĐẨY   '} ${media.storageKey} (${body.length} byte)`);
    if (!dryRun) await storage.putObject(media.storageKey, body, media.mimeType);
    report.uploaded++;
    newUrlOf.set(media.storageKey, target);
  }

  const posts = await prisma.post.findMany({
    where: { content: { contains: '/media/files/' } },
    select: { id: true, content: true },
  });
  for (const post of posts) {
    let content = post.content;
    for (const [key, target] of newUrlOf) {
      content = content.replace(oldUrlPattern(key), target);
    }
    if (content === post.content) continue;
    log(`${dryRun ? 'SẼ SỬA' : 'SỬA   '} bài #${post.id}`);
    if (!dryRun) await prisma.post.update({ where: { id: post.id }, data: { content } });
    report.postsUpdated++;
  }
  return report;
}
