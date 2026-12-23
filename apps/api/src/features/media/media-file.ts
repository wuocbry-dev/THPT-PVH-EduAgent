import { mediaKindOf, type MediaKind } from '@pvh/shared';
import type { Media, Prisma } from '../../generated/prisma/client.js';
import type { StorageService } from '../../infrastructure/storage/storage.service.js';

// Bảng media chỉ lưu khoá object và loại MIME: địa chỉ công khai suy ra từ khoá (kho đang dùng), loại ảnh/video/tệp suy ra từ
// MIME (bảng file_types). Phần còn lại của ứng dụng dùng MediaFile, không tự ghép địa chỉ.
export type MediaFile = Omit<Media, 'size'> & { url: string; kind: MediaKind; size: number };

type Urls = Pick<StorageService, 'publicUrl'>;

export function toMediaFile(storage: Urls, row: Media): MediaFile {
  return { ...row, size: Number(row.size), url: storage.publicUrl(row.storageKey), kind: kindOfMime(row.mimeType) };
}

export function kindOfMime(mimeType: string): MediaKind {
  const kind = mediaKindOf(mimeType);
  if (!kind) throw new Error(`Loại tệp ngoài danh mục: ${mimeType}`);
  return kind;
}

// Địa chỉ ảnh đại diện, ảnh bìa… từ quan hệ tới bảng media (rỗng khi không có).
export const mediaUrl = (storage: Urls, media: { storageKey: string } | null | undefined): string | null =>
  media ? storage.publicUrl(media.storageKey) : null;

// Điều kiện lọc theo loại trong truy vấn.
export const OF_KIND: Record<MediaKind | 'VISUAL', Prisma.MediaWhereInput> = {
  IMAGE: { fileType: { kind: 'IMAGE' } },
  VIDEO: { fileType: { kind: 'VIDEO' } },
  DOCUMENT: { fileType: { kind: 'DOCUMENT' } },
  // Ảnh và video (không gồm tệp đính kèm).
  VISUAL: { fileType: { kind: { in: ['IMAGE', 'VIDEO'] } } },
};
