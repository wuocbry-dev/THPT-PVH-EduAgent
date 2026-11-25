import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { HERO_VIDEO_MAX_BYTES, HERO_VIDEO_TOO_BIG, mediaKindOf, type MediaPresignDto, type SiteMediaDto } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { MediaService } from '../media/media.service.js';
import type { SiteMediaPresignInput } from './dto/settings.dto.js';

const canManage = (user: AuthUser) => assertPermission(user, 'setting:manage');

// Bước 49 – ảnh/video quản trị tải từ máy lên làm banner trang chủ, không cần nằm trong bài viết. Đi đúng luồng media công khai
// của bước 11 (presign → PUT → complete, nhận dạng magic bytes), chỉ khác quyền (`setting:manage`) và cờ `for_site`.
@Injectable()
export class SiteMediaService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaService,
  ) {}

  async list(user: AuthUser): Promise<SiteMediaDto[]> {
    assertPermission(user, 'system:read');
    const [rows, used] = await Promise.all([this.media.listSite(), this.selectedIds()]);
    return rows.flatMap((m): SiteMediaDto[] =>
      m.kind === 'DOCUMENT'
        ? []
        : [
            {
              mediaId: m.id.toString(),
              url: m.url,
              kind: m.kind,
              size: m.size,
              createdAt: m.createdAt.toISOString(),
              inUse: used.has(m.id.toString()),
            },
          ],
    );
  }

  async presign(user: AuthUser, input: SiteMediaPresignInput, ip?: string): Promise<MediaPresignDto> {
    canManage(user);
    if (mediaKindOf(input.mimeType) === 'VIDEO' && input.size > HERO_VIDEO_MAX_BYTES) throw new BadRequestException(HERO_VIDEO_TOO_BIG);
    return this.media.presign(user, { filename: 'banner', ...input }, { ip }, canManage, { forSite: true });
  }

  async complete(user: AuthUser, id: string, ip?: string): Promise<SiteMediaDto> {
    canManage(user);
    const media = await this.media.completeSite(user, id, { ip }, canManage);
    const used = await this.selectedIds();
    return {
      mediaId: media.id.toString(),
      url: media.url,
      kind: media.kind === 'VIDEO' ? 'VIDEO' : 'IMAGE',
      size: media.size,
      createdAt: media.createdAt.toISOString(),
      inUse: used.has(media.id.toString()),
    };
  }

  async remove(user: AuthUser, id: string, ip?: string): Promise<void> {
    canManage(user);
    if ((await this.selectedIds()).has(id)) {
      throw new ConflictException('File đang được dùng làm banner trang chủ. Hãy chọn ảnh/video khác và lưu cấu hình trước khi xoá.');
    }
    await this.media.removeSite(user, id, { ip });
  }

  // Mã ảnh/video banner đang lưu trong cấu hình.
  private async selectedIds(): Promise<Set<string>> {
    const rows = await this.prisma.systemSetting.findMany({
      where: { key: { in: ['site.hero_media_id', 'site.hero_video_id'] } },
      select: { value: true },
    });
    return new Set(rows.map((r) => r.value));
  }
}
