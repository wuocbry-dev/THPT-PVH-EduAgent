import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

export interface PublishedMedia {
  id: bigint;
  url: string;
  size: number;
  // Bài đã đăng chứa media (mới nhất), để trang chủ dẫn "Xem trong bài viết"; null = tải riêng cho banner.
  postSlug: string | null;
}

// Media banner trang chủ (ảnh site.hero_media_id, video site.hero_video_id – bước 49) là media quản trị tải riêng cho banner
// (for_site), hoặc media đã công khai sẵn: READY, đúng loại, đang là ảnh đại diện hoặc nằm trong nội dung của ít nhất một bài PUBLISHED. Bài bị gỡ thì media tự thôi
// hiển thị (kiểm lại mỗi lần đọc cấu hình công khai), không lộ media của bài nháp.
export async function findPublishedMedia(
  prisma: PrismaService,
  mediaId: string,
  kind: 'IMAGE' | 'VIDEO',
): Promise<PublishedMedia | null> {
  if (!/^\d{1,18}$/.test(mediaId)) return null;
  const media = await prisma.media.findUnique({
    where: { id: BigInt(mediaId) },
    select: { id: true, url: true, storageKey: true, status: true, kind: true, size: true, forSite: true },
  });
  if (!media || media.status !== 'READY' || media.kind !== kind) return null;
  if (media.forSite) return { id: media.id, url: media.url, size: media.size, postSlug: null };
  const post = await prisma.post.findFirst({
    where: {
      status: 'PUBLISHED',
      OR: [...(kind === 'IMAGE' ? [{ thumbnailUrl: media.url }] : []), { content: { contains: media.storageKey } }],
    },
    orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
    select: { slug: true },
  });
  return post ? { id: media.id, url: media.url, size: media.size, postSlug: post.slug } : null;
}

export async function findPublishedImage(prisma: PrismaService, mediaId: string): Promise<{ id: bigint; url: string } | null> {
  return findPublishedMedia(prisma, mediaId, 'IMAGE');
}
