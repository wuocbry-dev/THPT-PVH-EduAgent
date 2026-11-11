import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

// Ảnh banner trang chủ (cấu hình site.hero_media_id) chỉ được là ảnh đã công khai sẵn: media READY loại IMAGE, đang là
// ảnh đại diện hoặc nằm trong nội dung của ít nhất một bài PUBLISHED. Bài bị gỡ thì ảnh tự thôi hiển thị (kiểm lại mỗi lần
// đọc cấu hình công khai), không lộ ảnh của bài nháp.
export async function findPublishedImage(prisma: PrismaService, mediaId: string): Promise<{ id: bigint; url: string } | null> {
  if (!/^\d{1,18}$/.test(mediaId)) return null;
  const media = await prisma.media.findUnique({
    where: { id: BigInt(mediaId) },
    select: { id: true, url: true, storageKey: true, status: true, kind: true },
  });
  if (!media || media.status !== 'READY' || media.kind !== 'IMAGE') return null;
  const post = await prisma.post.findFirst({
    where: { status: 'PUBLISHED', OR: [{ thumbnailUrl: media.url }, { content: { contains: media.storageKey } }] },
    select: { id: true },
  });
  return post ? { id: media.id, url: media.url } : null;
}
