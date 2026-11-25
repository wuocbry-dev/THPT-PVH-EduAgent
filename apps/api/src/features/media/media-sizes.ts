import type { ImageSize } from '../../common/utils/image-dimensions.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import type { StorageService } from '../../infrastructure/storage/storage.service.js';
import { collectMediaRefs, withImageSizes, type ImageSizeLookup } from '../posts/post-content.js';

// Bước 50 – tra kích thước ảnh trong bảng `media` (một truy vấn) để chèn vào nội dung/DTO lúc ĐỌC; không ghi gì.
export async function lookupImageSizes(
  prisma: PrismaService,
  refs: { ids?: readonly string[]; keys?: readonly string[] },
): Promise<ImageSizeLookup> {
  const ids = [...new Set(refs.ids ?? [])].filter((id) => /^\d{1,18}$/.test(id)).map((id) => BigInt(id));
  const keys = [...new Set(refs.keys ?? [])];
  const byId = new Map<string, ImageSize>();
  const byKey = new Map<string, ImageSize>();
  if (ids.length === 0 && keys.length === 0) return { byId, byKey };
  const rows = await prisma.media.findMany({
    where: {
      kind: 'IMAGE',
      width: { not: null },
      height: { not: null },
      OR: [...(ids.length > 0 ? [{ id: { in: ids } }] : []), ...(keys.length > 0 ? [{ storageKey: { in: keys } }] : [])],
    },
    select: { id: true, storageKey: true, width: true, height: true },
  });
  for (const r of rows) {
    const size = { width: r.width!, height: r.height! };
    byId.set(r.id.toString(), size);
    byKey.set(r.storageKey, size);
  }
  return { byId, byKey };
}

// Nội dung bài để hiển thị: mọi <img> có width/height lấy từ kho (ảnh không tra được giữ nguyên).
export async function contentWithImageSizes(prisma: PrismaService, storage: StorageService, html: string): Promise<string> {
  const keyFromUrl = (url: string) => storage.keyFromUrl(url);
  const refs = collectMediaRefs(html, keyFromUrl);
  if (refs.ids.length === 0 && refs.keys.length === 0) return html;
  return withImageSizes(html, await lookupImageSizes(prisma, refs), keyFromUrl);
}

// Kích thước ảnh theo URL (ảnh đại diện của bài): tra theo khoá object của URL.
export async function imageSizesByUrl(
  prisma: PrismaService,
  storage: StorageService,
  urls: readonly (string | null | undefined)[],
): Promise<(url: string | null | undefined) => ImageSize | null> {
  const keyOf = new Map<string, string>();
  for (const url of urls) {
    const key = url ? storage.keyFromUrl(url) : null;
    if (url && key) keyOf.set(url, key);
  }
  const { byKey } = await lookupImageSizes(prisma, { keys: [...keyOf.values()] });
  return (url) => {
    const key = url ? keyOf.get(url) : undefined;
    return key ? (byKey.get(key) ?? null) : null;
  };
}
