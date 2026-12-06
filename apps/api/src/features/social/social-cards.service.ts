import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { SOCIAL_CARD_TEMPLATE_INFO, type SocialCardResultDto } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { MediaService } from '../media/media.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { CardRenderError, renderCard, type RenderCardInput } from './cards/render-card.js';
import { cardSchema, type CardInput } from './dto/social.dto.js';
import { parseOr400 } from './social-accounts.service.js';

const CARDS_PER_HOUR = 60;

// Bước 54 – vẽ ảnh thẻ theo mẫu của trường (POST /social/cards): ô chữ + tối đa một ảnh thật (luật resolveForPost: tự tải lên,
// thuộc bài nguồn, hoặc mọi ảnh khi có post:approve). Ảnh đọc bytes qua StorageService, vẽ trong worker, lưu qua
// MediaService.createFromBuffer (người tạo là chủ, kiểm quyền social:publish).
@Injectable()
export class SocialCardsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimitService,
    private readonly media: MediaService,
    private readonly storage: StorageService,
    private readonly settings: SettingsService,
  ) {}

  async create(actor: AuthUser, body: unknown, ip?: string): Promise<SocialCardResultDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(cardSchema, body);
    const { count, retryAfterSec } = await this.limits.increment('social-card', actor.id, 3600);
    if (count > CARDS_PER_HOUR) throw new HttpException(`Bạn tạo ảnh quá nhiều lần, thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    const image = await this.render(actor, input);
    const dto = await this.media.createFromBuffer(actor, image, { channel: 'web', ip }, (u) => assertPermission(u, 'social:publish'));
    return { mediaId: dto.id, url: dto.url, width: dto.width ?? 1080, height: dto.height ?? 1350 };
  }

  // Tool AI / bước kế hoạch: vẽ rồi lưu như media (không tính giới hạn tạo ảnh của web; vẫn kiểm quyền).
  async renderAndStore(actor: AuthUser, input: CardInput, channel: 'web' | 'telegram' | 'scheduler'): Promise<SocialCardResultDto> {
    assertPermission(actor, 'social:publish');
    const parsed = cardSchema.parse(input);
    const image = await this.render(actor, parsed);
    const dto = await this.media.createFromBuffer(actor, image, { channel }, (u) => assertPermission(u, 'social:publish'));
    return { mediaId: dto.id, url: dto.url, width: dto.width ?? 1080, height: dto.height ?? 1350 };
  }

  // Chỉ vẽ, không lưu.
  async render(actor: AuthUser, input: CardInput): Promise<Buffer> {
    const info = SOCIAL_CARD_TEMPLATE_INFO[input.template];
    if (info.photo === 'required' && !input.photoMediaId) throw new BadRequestException(`Mẫu "${info.name}" cần một ảnh thật`);
    const photo = info.photo !== 'none' && input.photoMediaId ? await this.photoBytes(actor, input.photoMediaId, input.sourcePostId ?? null) : null;
    // Chỉ giữ ô chữ mẫu này dùng.
    const fields = Object.fromEntries(Object.entries(input.fields).filter(([k, v]) => v && (info.fields as readonly string[]).includes(k))) as RenderCardInput['fields'];
    fields.headline = input.fields.headline;
    try {
      return await renderCard({ template: input.template, fields, photo, schoolName: String(await this.settings.effective('school.name')) });
    } catch (err) {
      if (err instanceof CardRenderError) throw new BadRequestException(err.message);
      throw err;
    }
  }

  private async photoBytes(actor: AuthUser, mediaId: string, sourcePostId: string | null): Promise<Buffer> {
    const inPost = sourcePostId
      ? new Set((await this.prisma.media.findMany({ where: { postId: BigInt(sourcePostId) }, select: { id: true } })).map((m) => m.id.toString()))
      : undefined;
    const [m] = await this.media.resolveForPost(actor, [mediaId], { inPost });
    if (!m || m.kind !== 'IMAGE') throw new BadRequestException('Ảnh thật phải là ảnh (không phải video hay tệp)');
    const bytes = await this.storage.readHead(m.storageKey, m.size);
    if (!bytes || bytes.length < m.size) throw new BadRequestException('Không đọc được ảnh trong kho, hãy chọn ảnh khác');
    return bytes;
  }
}
