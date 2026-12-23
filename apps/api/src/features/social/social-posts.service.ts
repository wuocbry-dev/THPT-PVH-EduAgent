import { BadRequestException, ConflictException, Inject, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  builtinOccasion,
  PORTAL_INFO,
  portalSections,
  portalsFor,
  SOCIAL_CHANNEL_NAMES,
  SOCIAL_EDIT_LOCK_MINUTES,
  SOCIAL_FREE_TEXT_MAX,
  SOCIAL_RESHARE_CONFIRM,
  SOCIAL_STUDENT_PHOTO_NOTE,
  SOCIAL_TEXT_MAX,
  type AgentActionDto,
  type SocialCardFields,
  type SocialCardTemplate,
  type SocialChannel,
  type SocialPostDto,
  type SocialPostListDto,
  type SocialSourcePreviewDto,
  type SocialStatus,
} from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { stripHtml } from '../../common/utils/sanitize-content.js';
import type { Env } from '../../config/env.validation.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { JOB_SOCIAL_PUBLISH, SOCIAL_QUEUE, socialJobId } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { AgentActionsService } from '../agent-actions/agent-actions.service.js';
import type { AuditChannel } from '../audit-log/audit-log.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { MediaService } from '../media/media.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { isPublicHttps } from '../../common/utils/public-url.js';
import { SOCIAL_CHANNEL, type SocialChannelDriver } from './channels/social-channel.js';
import {
  cancelSocialPostSchema,
  createSocialPostSchema,
  scheduleSocialPostSchema,
  socialListSchema,
  socialSourceQuerySchema,
  updateSocialPostSchema,
  zaloDoneSchema,
  type CreateSocialPostInput,
  type ScheduleSocialPostInput,
} from './dto/social.dto.js';
import { parseOr400, SocialAccountsService } from './social-accounts.service.js';
import { SocialCardsService } from './social-cards.service.js';
import { SocialOccasionsService } from './social-occasions.service.js';
import { aggregateSocialStatus, isZaloUrl, normalizeSocialText, normalizeZaloTitle, publishAtProblem } from './social-rules.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { mediaUrl, OF_KIND } from '../media/media-file.js';

const INCLUDE = {
  post: { select: { id: true, title: true, slug: true, status: true, publishAt: true, publishedAt: true } },
  event: { select: { id: true, title: true, startAt: true, audience: true } },
  cardMedia: { select: { id: true, storageKey: true } },
  media: { orderBy: { position: 'asc' }, include: { media: { select: { id: true, storageKey: true, width: true, height: true } } } },
  targets: { orderBy: { channel: 'asc' }, include: { doer: { select: { fullName: true } } } },
  creator: { select: { fullName: true } },
  scheduler: { select: { fullName: true } },
  customOccasion: { select: { id: true, title: true, tone: true } },
} satisfies Prisma.SocialPostInclude;
type Row = Prisma.SocialPostGetPayload<{ include: typeof INCLUDE }>;

const PAGE_SIZE = 20;
const vnTime = (d: Date) =>
  d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hour12: false });
const vnDay = (d: Date) => d.toLocaleDateString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric' });

// Bước 54 – bài mạng xã hội: soạn (nháp), sửa, hẹn giờ (người có quyền duyệt một lần), huỷ, gỡ trên Facebook, đánh dấu Zalo
// đã đăng tay. Quyền social:publish kiểm TRƯỚC khi đọc body hay tìm bản ghi. Nguồn chỉ là bài đã đăng/đã hẹn, sự kiện toàn
// trường, hoặc bài tự do ngắn. Đăng thật chỉ ở hàng đợi `social` (SocialPublisherService), không bao giờ ở đây.
@Injectable()
export class SocialPostsService implements OnModuleInit {
  private readonly webOrigin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly settings: SettingsService,
    private readonly media: MediaService,
    private readonly cards: SocialCardsService,
    private readonly accounts: SocialAccountsService,
    private readonly queue: QueueService,
    private readonly actions: AgentActionsService,
    private readonly occasions: SocialOccasionsService,
    @Inject(SOCIAL_CHANNEL) private readonly channel: SocialChannelDriver,
    private readonly storage: StorageService,
    config: ConfigService<Env, true>,
  ) {
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true }).replace(/\/+$/, '');
  }

  // Hai tool có xác nhận của Trợ lý AI: thao tác chạy khi chính người ra lệnh bấm Xác nhận (kiểm quyền lại ở đây).
  onModuleInit(): void {
    this.actions.registerHandler('schedule_social_post', {
      execute: async (user, payload, meta) => {
        const p = payload as { socialPostId: string; publishAt?: string; now?: boolean };
        const dto = await this.schedule(user, p.socialPostId, { publishAt: p.publishAt, now: p.now }, meta.ip, meta.channel);
        return { message: `Đã hẹn đăng bài mạng xã hội #${dto.id} lúc ${vnTime(new Date(dto.publishAt!))}.` };
      },
    });
    this.actions.registerHandler('cancel_social_post', {
      execute: async (user, payload, meta) => {
        const p = payload as { socialPostId: string };
        await this.cancel(user, p.socialPostId, { reason: 'Huỷ qua Trợ lý AI' }, meta.ip, meta.channel);
        return { message: `Đã huỷ hẹn đăng bài mạng xã hội #${p.socialPostId}.` };
      },
    });
  }

  // ───────────── Đọc ─────────────

  async list(actor: AuthUser, query: unknown): Promise<SocialPostListDto> {
    assertPermission(actor, 'social:publish');
    const q = parseOr400(socialListSchema, query);
    const byTab: Record<string, Prisma.SocialPostWhereInput> = {
      upcoming: { status: { in: ['SCHEDULED', 'PUBLISHING'] } },
      published: { targets: { some: { status: { in: ['PUBLISHED', 'REMOVED'] } } } },
      attention: { OR: [{ status: { in: ['FAILED', 'REMINDED'] } }, { targets: { some: { status: { in: ['FAILED', 'SKIPPED', 'REMINDED'] } } } }] },
      draft: { status: 'DRAFT' },
    };
    const where: Prisma.SocialPostWhereInput = { AND: [byTab[q.tab]!, q.channel ? { targets: { some: { channel: q.channel } } } : {}] };
    const [rows, total] = await Promise.all([
      this.prisma.socialPost.findMany({
        where,
        include: INCLUDE,
        orderBy: q.tab === 'upcoming' ? [{ publishAt: 'asc' }, { id: 'asc' }] : [{ updatedAt: 'desc' }, { id: 'desc' }],
        skip: (q.page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      this.prisma.socialPost.count({ where }),
    ]);
    return { items: rows.map((r) => this.toDto(r)), total, page: q.page, pageSize: PAGE_SIZE };
  }

  async get(actor: AuthUser, id: string): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    return this.toDto(await this.rowOrThrow(id));
  }

  // ───────────── Soạn, sửa ─────────────

  async create(actor: AuthUser, body: unknown, ip?: string, channel: AuditChannel = 'web'): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(createSocialPostSchema, body);
    const source = await this.resolveSource(input.source);
    const zaloManual = (await this.settings.effective('social.zalo_manual')) !== 'false';
    if (input.channels.includes('ZALO') && !zaloManual) throw new BadRequestException('Zalo bán tự động đang tắt ở trang Cấu hình');
    const texts = await this.texts(input, source);
    const media = await this.resolveMedia(actor, input.cardMediaId ?? null, input.photoMediaIds, source.postId);
    const occasion = await this.occasionColumns(input.occasion);
    const row = await this.prisma.socialPost.create({
      data: {
        sourceKind: input.source.kind,
        postId: source.postId,
        eventId: source.eventId,
        template: input.template,
        cardFields: input.cardFields as Prisma.InputJsonValue,
        cardMediaId: media.cardMediaId,
        cardMotif: input.cardMotif ?? null,
        ...occasion,
        createdBy: BigInt(actor.id),
        media: { create: media.photoIds.map((mediaId, i) => ({ mediaId, position: i + 1 })) },
        targets: {
          create: input.channels.map((c) => ({
            channel: c,
            mode: c === 'FACEBOOK' ? ('API' as const) : ('MANUAL' as const),
            title: c === 'ZALO' ? (texts.zaloTitle ?? '') : null,
            text: (c === 'FACEBOOK' ? texts.facebookText : texts.zaloText) ?? '',
          })),
        },
      },
      include: INCLUDE,
    });
    await this.record(actor, 'social.draft', row.id, ip, channel, this.auditParams(row));
    return this.toDto(row);
  }

  async update(actor: AuthUser, id: string, body: unknown, ip?: string): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(updateSocialPostSchema, body);
    const row = await this.rowOrThrow(id);
    this.assertEditable(row);
    const source = await this.resolveSource(this.sourceOf(row), true);
    const texts = await this.texts({ ...input, channels: input.channels ?? row.targets.map((t) => t.channel) }, source, row);
    const media =
      input.cardMediaId !== undefined || input.photoMediaIds !== undefined
        ? await this.resolveMedia(actor, input.cardMediaId === undefined ? (row.cardMediaId?.toString() ?? null) : input.cardMediaId, input.photoMediaIds ?? row.media.map((m) => m.mediaId.toString()), source.postId, row)
        : null;
    const channels = input.channels ?? row.targets.map((t) => t.channel);
    if (channels.includes('ZALO') && (await this.settings.effective('social.zalo_manual')) === 'false' && !row.targets.some((t) => t.channel === 'ZALO')) {
      throw new BadRequestException('Zalo bán tự động đang tắt ở trang Cấu hình');
    }
    const status = row.status as SocialStatus;
    const occasion = input.occasion === undefined ? undefined : await this.occasionColumns(input.occasion);
    await this.prisma.$transaction(async (tx) => {
      await tx.socialPost.update({
        where: { id: row.id },
        data: {
          template: input.template,
          cardFields: input.cardFields as Prisma.InputJsonValue | undefined,
          ...(media ? { cardMediaId: media.cardMediaId } : {}),
          ...(input.cardMotif !== undefined ? { cardMotif: input.cardMotif } : {}),
          ...occasion,
        },
      });
      if (media) {
        await tx.socialPostMedia.deleteMany({ where: { socialPostId: row.id } });
        if (media.photoIds.length) await tx.socialPostMedia.createMany({ data: media.photoIds.map((mediaId, i) => ({ socialPostId: row.id, mediaId, position: i + 1 })) });
      }
      // Kênh bỏ chọn thì xoá dòng (chỉ khi chưa đăng); kênh mới thêm theo trạng thái hiện tại của bài.
      for (const t of row.targets) if (!channels.includes(t.channel)) await tx.socialPostTarget.delete({ where: { socialPostId_channel: { socialPostId: row.id, channel: t.channel } } });
      for (const c of channels) {
        const text = (c === 'FACEBOOK' ? texts.facebookText : texts.zaloText) ?? '';
        const existing = row.targets.find((t) => t.channel === c);
        if (existing) {
          await tx.socialPostTarget.update({ where: { socialPostId_channel: { socialPostId: row.id, channel: c } }, data: { text, ...(c === 'ZALO' ? { title: texts.zaloTitle ?? '' } : {}) } });
        } else {
          await tx.socialPostTarget.create({
            data: { socialPostId: row.id, channel: c, mode: c === 'FACEBOOK' ? 'API' : 'MANUAL', title: c === 'ZALO' ? (texts.zaloTitle ?? '') : null, text, status: status === 'SCHEDULED' ? 'SCHEDULED' : 'DRAFT' },
          });
        }
      }
    });
    if (status === 'SCHEDULED') await this.validateForSchedule(await this.rowOrThrow(id), row.publishAt!);
    const fresh = await this.syncStatus(row.id);
    if (status === 'SCHEDULED') await this.enqueue(fresh);
    await this.record(actor, 'social.edit', row.id, ip, 'web', this.auditParams(fresh));
    return this.toDto(fresh);
  }

  // ───────────── Hẹn, huỷ ─────────────

  async schedule(actor: AuthUser, id: string, body: unknown, ip?: string, channel: AuditChannel = 'web'): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(scheduleSocialPostSchema, body);
    const row = await this.rowOrThrow(id);
    if (!['DRAFT', 'SCHEDULED'].includes(row.status)) throw new ConflictException('Chỉ hẹn được bài nháp hoặc bài đang hẹn (bài đã đăng/đã huỷ thì tạo bài mới)');
    const now = new Date();
    const publishAt = await this.checkSchedule(row, input, now);
    try {
      await this.prisma.$transaction([
        this.prisma.socialPost.update({ where: { id: row.id }, data: { status: 'SCHEDULED', publishAt, scheduledBy: BigInt(actor.id), scheduledAt: now, cancelledAt: null, cancelReason: null } }),
        this.prisma.socialPostTarget.updateMany({ where: { socialPostId: row.id }, data: { status: 'SCHEDULED', attempts: 0, lastError: null } }),
      ]);
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Bài web này đang có một bài mạng xã hội khác hẹn đăng; huỷ bài đó trước');
      throw err;
    }
    const fresh = await this.rowOrThrow(id);
    await this.enqueue(fresh);
    await this.record(actor, 'social.schedule', row.id, ip, channel, { ...this.auditParams(fresh), publishAt: publishAt.toISOString(), immediate: !!input.now });
    return this.toDto(fresh);
  }

  async cancel(actor: AuthUser, id: string, body: unknown, ip?: string, channel: AuditChannel = 'web'): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(cancelSocialPostSchema, body ?? {});
    const row = await this.rowOrThrow(id);
    if (!row.targets.some((t) => t.status === 'SCHEDULED' || t.status === 'DRAFT')) throw new ConflictException('Bài không còn kênh nào chờ đăng để huỷ');
    await this.prisma.$transaction([
      this.prisma.socialPostTarget.updateMany({ where: { socialPostId: row.id, status: { in: ['SCHEDULED', 'DRAFT'] } }, data: { status: 'CANCELLED' } }),
      this.prisma.socialPost.update({ where: { id: row.id }, data: { cancelledAt: new Date(), cancelReason: input.reason || 'Người dùng huỷ' } }),
    ]);
    const fresh = await this.syncStatus(row.id);
    await this.record(actor, 'social.cancel', row.id, ip, channel, this.auditParams(fresh));
    return this.toDto(fresh);
  }

  // Gỡ bài đã lên Fanpage (người dùng bấm, có xác nhận ở web).
  async removeFacebook(actor: AuthUser, id: string, ip?: string): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const row = await this.rowOrThrow(id);
    const target = row.targets.find((t) => t.channel === 'FACEBOOK');
    if (!target || target.status !== 'PUBLISHED' || !target.externalId) throw new ConflictException('Bài chưa đăng lên Facebook nên không gỡ được');
    const account = await this.accounts.activeFacebook();
    if (!account) throw new ConflictException('Fanpage chưa kết nối hoặc cần kết nối lại, chưa gỡ được');
    try {
      await this.channel.remove(target.externalId, account.token);
    } catch {
      throw new BadRequestException('Facebook không gỡ được bài, hãy gỡ trực tiếp trên Fanpage');
    }
    await this.prisma.socialPostTarget.update({ where: { socialPostId_channel: { socialPostId: target.socialPostId, channel: target.channel } }, data: { status: 'REMOVED' } });
    const fresh = await this.syncStatus(row.id);
    await this.record(actor, 'social.remove', row.id, ip, 'web', { channel: 'FACEBOOK' });
    return this.toDto(fresh);
  }

  // Zalo bán tự động: người hẹn (hoặc người có quyền) bấm "Đã đăng" (dán liên kết zalo.me tuỳ chọn) hoặc "Bỏ qua".
  async zaloDone(actor: AuthUser, id: string, body: unknown, ip?: string): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(zaloDoneSchema, body ?? {});
    if (input.url && !isZaloUrl(input.url)) throw new BadRequestException('Liên kết phải là địa chỉ https:// thuộc zalo.me');
    const target = await this.zaloTarget(id);
    await this.prisma.socialPostTarget.update({ where: { socialPostId_channel: { socialPostId: target.socialPostId, channel: target.channel } }, data: { status: 'PUBLISHED', publishedAt: new Date(), doneBy: BigInt(actor.id), externalUrl: input.url || null } });
    const fresh = await this.syncStatus(target.socialPostId);
    await this.record(actor, 'social.manual_done', target.socialPostId, ip, 'web', { channel: 'ZALO', link: !!input.url });
    return this.toDto(fresh);
  }

  async zaloSkip(actor: AuthUser, id: string, ip?: string): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const target = await this.zaloTarget(id);
    await this.prisma.socialPostTarget.update({ where: { socialPostId_channel: { socialPostId: target.socialPostId, channel: target.channel } }, data: { status: 'SKIPPED', doneBy: BigInt(actor.id), lastError: 'Người dùng bỏ qua' } });
    const fresh = await this.syncStatus(target.socialPostId);
    await this.record(actor, 'social.manual_skip', target.socialPostId, ip, 'web', { channel: 'ZALO' });
    return this.toDto(fresh);
  }

  // ───────────── Dùng cho Trợ lý AI và kế hoạch ─────────────

  // Tool draft_social_post / bước kế hoạch: vẽ ảnh thẻ theo mẫu rồi tạo nháp (cùng đường kiểm như web).
  async draftWithCard(
    actor: AuthUser,
    input: Omit<CreateSocialPostInput, 'cardMediaId'>,
    channel: AuditChannel,
  ): Promise<SocialPostDto> {
    assertPermission(actor, 'social:publish');
    const source = await this.resolveSource(input.source);
    // Bước 55: bài gắn dịp – ngày trên ảnh là ngày của dịp (dương, kèm âm lịch) do code tính.
    const occ = input.occasion ? await this.occasions.resolveOccurrence(input.occasion) : null;
    const occDate = occ ? `${occ.date.slice(8, 10)}/${occ.date.slice(5, 7)}/${occ.date.slice(0, 4)}` : undefined;
    const fields: SocialCardFields = {
      ...input.cardFields,
      dateLabel: input.cardFields.dateLabel ?? occDate ?? (source.date ? vnDay(source.date) : undefined),
      ...(occ?.lunarLabel && !input.cardFields.lunarLabel ? { lunarLabel: occ.lunarLabel } : {}),
    };
    const card = await this.cards.renderAndStore(
      actor,
      { template: input.template, fields, photoMediaId: input.photoMediaIds[0] ?? null, sourcePostId: source.postId?.toString() ?? null, motif: input.cardMotif ?? null, tone: occ?.tone ?? null },
      channel,
    );
    return this.create(actor, { ...input, cardFields: fields, cardMediaId: card.mediaId }, undefined, channel);
  }

  // Kiểm như khi hẹn (không ghi) rồi tạo yêu cầu chờ xác nhận; câu xác nhận ghi rõ kênh, giờ, số ảnh.
  async proposeSchedule(actor: AuthUser, socialPostId: string, input: ScheduleSocialPostInput, channel: AuditChannel): Promise<AgentActionDto & { duplicate?: boolean }> {
    assertPermission(actor, 'social:publish');
    const row = await this.rowOrThrow(socialPostId);
    if (!['DRAFT', 'SCHEDULED'].includes(row.status)) throw new ConflictException('Chỉ hẹn được bài nháp hoặc bài đang hẹn');
    const publishAt = await this.checkSchedule(row, input, new Date());
    const when = input.now ? 'ngay khi xác nhận' : `lúc ${vnTime(publishAt)}`;
    const parts = row.targets.map((t) => (t.channel === 'FACEBOOK' ? `Facebook ${when}` : `Zalo: nhắc bạn đăng tay ${when}`));
    const description = `Hẹn đăng bài mạng xã hội #${row.id} (${this.sourceTitle(row)}): ${parts.join('; ')}; 1 ảnh thẻ + ${row.media.length} ảnh thật. ${SOCIAL_STUDENT_PHOTO_NOTE}`;
    return this.actions.proposeCustom(
      actor,
      'schedule_social_post',
      { description, payload: { socialPostId: row.id.toString(), publishAt: input.now ? undefined : publishAt.toISOString(), now: !!input.now }, auditParams: { socialPostId: row.id.toString(), channels: row.targets.map((t) => t.channel) } },
      channel,
    );
  }

  async proposeCancel(actor: AuthUser, socialPostId: string, channel: AuditChannel): Promise<AgentActionDto & { duplicate?: boolean }> {
    assertPermission(actor, 'social:publish');
    const row = await this.rowOrThrow(socialPostId);
    if (!row.targets.some((t) => t.status === 'SCHEDULED' || t.status === 'DRAFT')) throw new ConflictException('Bài không còn kênh nào chờ đăng để huỷ');
    return this.actions.proposeCustom(
      actor,
      'cancel_social_post',
      { description: `Huỷ bài mạng xã hội #${row.id} (${this.sourceTitle(row)})${row.publishAt ? `, đang hẹn lúc ${vnTime(row.publishAt)}` : ''}`, payload: { socialPostId: row.id.toString() }, auditParams: { socialPostId: row.id.toString() } },
      channel,
    );
  }

  // Bước kế hoạch share_to_social: kiểm trước (không ghi). `postId` rỗng = bài sẽ do bước trước tạo (chưa kiểm được nguồn).
  async previewShare(actor: AuthUser, input: { postId: string | null; channels: SocialChannel[]; facebookText?: string | null; zaloTitle?: string | null; zaloText?: string | null; publishAt: string }): Promise<{ summary: string }> {
    assertPermission(actor, 'social:publish');
    const publishAt = new Date(input.publishAt);
    const problem = publishAtProblem(publishAt, new Date());
    if (problem) throw new BadRequestException(problem);
    if (input.channels.includes('FACEBOOK') && !(await this.accounts.activeFacebook())) throw new BadRequestException('Fanpage chưa kết nối hoặc cần kết nối lại; nhờ Quản trị kết nối trước khi hẹn đăng Facebook');
    if (input.channels.includes('ZALO') && (await this.settings.effective('social.zalo_manual')) === 'false') throw new BadRequestException('Zalo bán tự động đang tắt ở trang Cấu hình');
    if (input.postId) await this.resolveSource({ kind: 'POST', postId: input.postId });
    const hashtags = await this.hashtags();
    for (const [c, text] of [['FACEBOOK', input.facebookText], ['ZALO', input.zaloText]] as const) {
      if (!input.channels.includes(c)) continue;
      const r = normalizeSocialText(text ?? '', { webOrigin: this.webOrigin, sourceUrl: null, hashtags, webIsPublic: false });
      if (!r.ok) throw new BadRequestException(`${SOCIAL_CHANNEL_NAMES[c]}: ${r.error}`);
    }
    if (input.channels.includes('ZALO')) {
      const t = normalizeZaloTitle(input.zaloTitle ?? '');
      if (!t.ok) throw new BadRequestException(t.error);
    }
    const when = vnTime(publishAt);
    return { summary: input.channels.map((c) => (c === 'FACEBOOK' ? `Facebook lúc ${when}` : `Zalo: nhắc đăng tay lúc ${when}`)).join('; ') };
  }

  // Bài web bị gỡ/xoá (listener của PostsService): bài mạng xã hội đang hẹn → huỷ; đã lên Facebook → chỉ trả danh sách để báo.
  async onWebPostRemoved(postId: bigint): Promise<{ cancelled: { id: bigint; scheduledBy: bigint | null }[]; published: { id: bigint; scheduledBy: bigint | null }[] }> {
    const rows = await this.prisma.socialPost.findMany({ where: { postId }, include: { targets: true } });
    const cancelled: { id: bigint; scheduledBy: bigint | null }[] = [];
    const published: { id: bigint; scheduledBy: bigint | null }[] = [];
    for (const r of rows) {
      if (r.targets.some((t) => t.status === 'SCHEDULED')) {
        await this.prisma.socialPostTarget.updateMany({ where: { socialPostId: r.id, status: 'SCHEDULED' }, data: { status: 'CANCELLED', lastError: 'Bài trên website đã gỡ' } });
        await this.prisma.socialPost.update({ where: { id: r.id }, data: { cancelledAt: new Date(), cancelReason: 'Bài trên website đã gỡ' } });
        await this.syncStatus(r.id);
        cancelled.push({ id: r.id, scheduledBy: r.scheduledBy });
      }
      if (r.targets.some((t) => t.channel === 'FACEBOOK' && t.status === 'PUBLISHED')) published.push({ id: r.id, scheduledBy: r.scheduledBy });
    }
    return { cancelled, published };
  }

  // Trang soạn: nguồn (cùng kiểm tra như khi lưu), ảnh READY của bài nguồn để chọn làm ảnh thật, các lần đã chia sẻ bài này.
  async sourcePreview(actor: AuthUser, query: unknown): Promise<SocialSourcePreviewDto> {
    assertPermission(actor, 'social:publish');
    const q = parseOr400(socialSourceQuerySchema, query);
    if (q.kind !== 'FREE' && !q.id) throw new BadRequestException('Thiếu mã bài hoặc sự kiện');
    const source = q.kind === 'POST' ? { kind: 'POST' as const, postId: q.id! } : q.kind === 'EVENT' ? { kind: 'EVENT' as const, eventId: q.id! } : { kind: 'FREE' as const };
    const r = await this.resolveSource(source);
    const post = r.postId ? await this.prisma.post.findUniqueOrThrow({ where: { id: r.postId }, select: { slug: true, status: true } }) : null;
    const photos = r.postId
      ? await this.prisma.media.findMany({ where: { postId: r.postId, ...OF_KIND.IMAGE, status: 'READY' }, select: { id: true, storageKey: true, width: true, height: true }, orderBy: { id: 'asc' }, take: 24 })
      : [];
    const shares = r.postId || r.eventId
      ? await this.prisma.socialPost.findMany({
          where: r.postId ? { postId: r.postId } : { eventId: r.eventId },
          include: { targets: { orderBy: { channel: 'asc' } } },
          orderBy: { id: 'desc' },
          take: 10,
        })
      : [];
    return {
      source: { kind: q.kind, id: q.id ?? null, title: r.title, date: r.date?.toISOString() ?? null, url: r.url, status: post?.status ?? null },
      photos: photos.map((m) => ({ mediaId: m.id.toString(), url: this.storage.publicUrl(m.storageKey), width: m.width, height: m.height })),
      shares: shares.map((s) => ({
        id: s.id.toString(),
        status: s.status as SocialStatus,
        publishAt: s.publishAt?.toISOString() ?? null,
        targets: s.targets.map((t) => ({ channel: t.channel, status: t.status as SocialStatus, externalUrl: t.externalUrl })),
      })),
      textMax: r.max,
    };
  }

  // Dữ liệu nguồn cho "Viết giúp bằng AI": tiêu đề, sapo, đoạn đầu của bài đã đăng/đã hẹn, hoặc sự kiện toàn trường (cùng
  // kiểm tra như khi soạn). Quyền kiểm TRƯỚC khi đọc nguồn. Bước 55: kèm ảnh của bài nguồn (id, kích thước, ảnh đại diện,
  // chú thích ảnh đại diện) để AI chọn ảnh thật – không bao giờ URL.
  async writerSource(
    actor: AuthUser,
    source: CreateSocialPostInput['source'],
  ): Promise<{ kind: 'POST' | 'EVENT' | 'FREE'; lines: string[]; max: number; postId: bigint | null; photos: { id: string; width: number | null; height: number | null; cover: boolean; caption: string | null }[] }> {
    assertPermission(actor, 'social:publish');
    const resolved = await this.resolveSource(source);
    if (resolved.postId) {
      const post = await this.prisma.post.findUniqueOrThrow({ where: { id: resolved.postId }, select: { title: true, summary: true, content: true, thumbnailMediaId: true, thumbnailCaption: true } });
      const body = stripHtml(post.content).replace(/\s+/g, ' ').slice(0, 1500);
      const media = await this.prisma.media.findMany({ where: { postId: resolved.postId, ...OF_KIND.IMAGE, status: 'READY' }, select: { id: true, storageKey: true, width: true, height: true }, orderBy: { id: 'asc' }, take: 12 });
      return {
        kind: 'POST',
        lines: [`Tiêu đề: ${post.title}`, post.summary ? `Sapo: ${post.summary}` : '', `Đoạn đầu: ${body}`].filter(Boolean),
        max: resolved.max,
        postId: resolved.postId,
        photos: media.map((m) => {
          const cover = post.thumbnailMediaId === m.id;
          return { id: m.id.toString(), width: m.width, height: m.height, cover, caption: cover && post.thumbnailCaption ? post.thumbnailCaption.slice(0, 200) : null };
        }),
      };
    }
    if (resolved.eventId) {
      const ev = await this.prisma.event.findUniqueOrThrow({ where: { id: resolved.eventId }, select: { title: true, location: true, startAt: true, endAt: true } });
      return {
        kind: 'EVENT',
        lines: [`Sự kiện: ${ev.title}`, `Bắt đầu: ${vnTime(ev.startAt)}`, `Kết thúc: ${vnTime(ev.endAt)}`, ev.location ? `Địa điểm: ${ev.location}` : ''].filter(Boolean),
        max: resolved.max,
        postId: null,
        photos: [],
      };
    }
    return { kind: 'FREE', lines: [], max: resolved.max, postId: null, photos: [] };
  }

  manageUrl(id: bigint | string, roles: AuthUser['roles'] = ['PRINCIPAL']): string {
    const portal = portalsFor(roles).find((p) => portalSections(p).includes('mang-xa-hoi')) ?? (roles.includes('EDITOR') ? 'bien-tap' : 'bgh');
    return `${this.webOrigin}${PORTAL_INFO[portal].path}/mang-xa-hoi/${id}`;
  }

  // Trạng thái chung = hàm thuần từ trạng thái từng kênh.
  async syncStatus(id: bigint): Promise<Row> {
    const targets = await this.prisma.socialPostTarget.findMany({ where: { socialPostId: id }, select: { status: true } });
    await this.prisma.socialPost.update({ where: { id }, data: { status: aggregateSocialStatus(targets.map((t) => t.status as SocialStatus)) } });
    return this.prisma.socialPost.findUniqueOrThrow({ where: { id }, include: INCLUDE });
  }

  // ───────────── Nội bộ ─────────────

  private async checkSchedule(row: Row, input: ScheduleSocialPostInput, now: Date): Promise<Date> {
    const publishAt = input.now ? now : new Date(input.publishAt!);
    const problem = publishAtProblem(publishAt, now, !!input.now);
    if (problem) throw new BadRequestException(problem);
    await this.validateForSchedule(row, publishAt);
    if (row.postId && !input.confirmReshare) {
      const earlier = await this.prisma.socialPostTarget.findFirst({
        where: { status: 'PUBLISHED', socialPost: { postId: row.postId, id: { not: row.id } } },
        orderBy: { publishedAt: 'desc' },
      });
      if (earlier) {
        throw new ConflictException({
          message: `Bài này đã được chia sẻ lên ${SOCIAL_CHANNEL_NAMES[earlier.channel]} lúc ${earlier.publishedAt ? vnTime(earlier.publishedAt) : '?'}; gửi lại kèm xác nhận chia sẻ lại nếu vẫn muốn đăng`,
          code: SOCIAL_RESHARE_CONFIRM,
        });
      }
    }
    return publishAt;
  }

  // Điều kiện để hẹn: ảnh thẻ, chữ hợp lệ từng kênh, Facebook đã kết nối, nguồn còn hợp lệ với giờ đăng.
  private async validateForSchedule(row: Row, publishAt: Date): Promise<void> {
    if (!row.cardMediaId) throw new BadRequestException('Chưa tạo ảnh thẻ cho bài (bấm "Tạo ảnh")');
    if (row.targets.length === 0) throw new BadRequestException('Chọn ít nhất một kênh');
    for (const t of row.targets) {
      if (!t.text.trim()) throw new BadRequestException(`${SOCIAL_CHANNEL_NAMES[t.channel]}: chưa có nội dung`);
      if (t.channel === 'ZALO' && !(t.title ?? '').trim()) throw new BadRequestException('Zalo: chưa có tiêu đề');
    }
    if (row.targets.some((t) => t.channel === 'FACEBOOK') && !(await this.accounts.activeFacebook())) {
      throw new BadRequestException('Fanpage chưa kết nối hoặc cần kết nối lại; nhờ Quản trị kết nối trước khi hẹn đăng Facebook');
    }
    if (row.sourceKind === 'POST') {
      if (!row.post) throw new BadRequestException('Bài nguồn đã bị xoá');
      const ok = row.post.status === 'PUBLISHED' || (row.post.status === 'SCHEDULED' && row.post.publishAt !== null && row.post.publishAt <= publishAt);
      if (!ok) throw new BadRequestException('Bài trên website phải đã đăng, hoặc đã hẹn đăng trước giờ đăng mạng xã hội');
    }
    if (row.sourceKind === 'EVENT' && (!row.event || row.event.audience !== 'SCHOOL')) throw new BadRequestException('Chỉ chia sẻ sự kiện toàn trường');
  }

  private async enqueue(row: Row): Promise<void> {
    if (!row.publishAt) return;
    const delay = Math.max(0, row.publishAt.getTime() - Date.now());
    for (const t of row.targets.filter((x) => x.status === 'SCHEDULED')) {
      // Không có hàng đợi (dev không Redis): lượt quét bù mỗi phút vẫn đăng.
      await this.queue.enqueue(SOCIAL_QUEUE, JOB_SOCIAL_PUBLISH, { postId: row.id.toString(), channel: t.channel }, socialJobId(row.id.toString(), t.channel, row.publishAt), delay);
    }
  }

  private async resolveSource(
    source: CreateSocialPostInput['source'] | { kind: 'POST'; postId: string | null } | { kind: 'EVENT'; eventId: string | null },
    allowMissing = false,
  ): Promise<{ postId: bigint | null; eventId: bigint | null; url: string | null; date: Date | null; title: string | null; max: number }> {
    if (source.kind === 'FREE') return { postId: null, eventId: null, url: null, date: null, title: null, max: SOCIAL_FREE_TEXT_MAX };
    if (source.kind === 'POST') {
      if (!source.postId) {
        if (allowMissing) return { postId: null, eventId: null, url: null, date: null, title: null, max: SOCIAL_TEXT_MAX };
        throw new BadRequestException('Chưa chọn bài nguồn');
      }
      const post = await this.prisma.post.findUnique({ where: { id: parseId(source.postId) }, select: { id: true, title: true, slug: true, status: true, publishAt: true, publishedAt: true } });
      if (!post) throw new NotFoundException('Không tìm thấy bài viết');
      if (post.status !== 'PUBLISHED' && post.status !== 'SCHEDULED') throw new BadRequestException('Chỉ chia sẻ bài đã đăng hoặc đã hẹn đăng trên website');
      return { postId: post.id, eventId: null, url: `${this.webOrigin}/tin-tuc/${post.slug}`, date: post.publishedAt ?? post.publishAt, title: post.title, max: SOCIAL_TEXT_MAX };
    }
    if (!source.eventId) {
      if (allowMissing) return { postId: null, eventId: null, url: null, date: null, title: null, max: SOCIAL_TEXT_MAX };
      throw new BadRequestException('Chưa chọn sự kiện');
    }
    const event = await this.prisma.event.findUnique({ where: { id: parseId(source.eventId) }, select: { id: true, title: true, startAt: true, audience: true } });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện');
    if (event.audience !== 'SCHOOL') throw new BadRequestException('Chỉ chia sẻ sự kiện toàn trường (sự kiện của lớp, khối hay chỉ nhân sự không đưa ra ngoài)');
    return { postId: null, eventId: event.id, url: `${this.webOrigin}/lich-su-kien`, date: event.startAt, title: event.title, max: SOCIAL_TEXT_MAX };
  }

  private async hashtags(): Promise<string[]> {
    return String((await this.settings.effective('social.hashtags')) ?? '')
      .split(/\s+/)
      .filter((h) => h.startsWith('#'));
  }

  // Chuẩn hoá chữ từng kênh (rỗng = nháp chưa viết, cho phép lưu).
  private async texts(
    input: Pick<CreateSocialPostInput, 'channels'> & Partial<Pick<CreateSocialPostInput, 'facebookText' | 'zaloTitle' | 'zaloText'>>,
    source: { url: string | null; max: number },
    existing?: Row,
  ): Promise<{ facebookText: string | null; zaloTitle: string | null; zaloText: string | null }> {
    const hashtags = await this.hashtags();
    const webIsPublic = isPublicHttps(this.webOrigin);
    const one = (raw: string | null | undefined, fallback: string | null, label: string) => {
      const value = raw === undefined ? fallback : raw;
      if (!value || !value.trim()) return null;
      const r = normalizeSocialText(value, { max: source.max, webOrigin: this.webOrigin, sourceUrl: source.url, hashtags, webIsPublic });
      if (!r.ok) throw new BadRequestException(`${label}: ${r.error}`);
      return r.text;
    };
    const old = (c: SocialChannel) => existing?.targets.find((t) => t.channel === c);
    const facebookText = input.channels.includes('FACEBOOK') ? one(input.facebookText, old('FACEBOOK')?.text ?? null, 'Facebook') : null;
    const zaloText = input.channels.includes('ZALO') ? one(input.zaloText, old('ZALO')?.text ?? null, 'Zalo') : null;
    let zaloTitle: string | null = null;
    if (input.channels.includes('ZALO')) {
      const raw = input.zaloTitle === undefined ? (old('ZALO')?.title ?? null) : input.zaloTitle;
      if (raw && raw.trim()) {
        const r = normalizeZaloTitle(raw);
        if (!r.ok) throw new BadRequestException(r.error);
        zaloTitle = r.text;
      }
    }
    return { facebookText, zaloTitle, zaloText };
  }

  // Ảnh thẻ (do người dùng tạo qua /social/cards) + tối đa 3 ảnh thật (luật resolveForPost: tự tải, thuộc bài nguồn, hoặc mọi
  // ảnh khi có post:approve). Ảnh đã gắn sẵn ở bài đang sửa vẫn dùng được.
  private async resolveMedia(actor: AuthUser, cardMediaId: string | null, photoIds: string[], sourcePostId: bigint | null, existing?: Row): Promise<{ cardMediaId: bigint | null; photoIds: bigint[] }> {
    const inPost = new Set<string>([
      ...(sourcePostId ? (await this.prisma.media.findMany({ where: { postId: sourcePostId }, select: { id: true } })).map((m) => m.id.toString()) : []),
      ...(existing ? [existing.cardMediaId?.toString(), ...existing.media.map((m) => m.mediaId.toString())].filter((x): x is string => !!x) : []),
    ]);
    const ids = [...new Set([...(cardMediaId ? [cardMediaId] : []), ...photoIds])];
    const rows = await this.media.resolveForPost(actor, ids, { inPost });
    if (rows.some((m) => m.kind !== 'IMAGE')) throw new BadRequestException('Chỉ gắn được ảnh (không video, không tệp)');
    return { cardMediaId: cardMediaId ? BigInt(cardMediaId) : null, photoIds: photoIds.map((x) => BigInt(x)) };
  }

  private assertEditable(row: Row): void {
    if (row.status === 'DRAFT') return;
    if (row.status === 'SCHEDULED' && row.publishAt && row.publishAt.getTime() - Date.now() >= SOCIAL_EDIT_LOCK_MINUTES * 60_000) return;
    throw new ConflictException(`Chỉ sửa được bài nháp, hoặc bài đã hẹn còn ít nhất ${SOCIAL_EDIT_LOCK_MINUTES} phút trước giờ đăng`);
  }

  private async zaloTarget(id: string) {
    const row = await this.rowOrThrow(id);
    const target = row.targets.find((t) => t.channel === 'ZALO');
    if (!target || target.status !== 'REMINDED') throw new ConflictException('Bài Zalo này không ở trạng thái chờ đăng tay');
    return target;
  }

  // Bước 55: cột dịp của bài (null = bỏ gắn dịp). Ngày phải đúng một lần xảy ra của dịp (resolveOccurrence, 400 nếu sai).
  private async occasionColumns(ref: { occasionKey?: string | null; customId?: string | null; occursOn: string } | null | undefined) {
    if (!ref) return { occasionKey: null, customOccasionId: null, occasionDate: null };
    const o = await this.occasions.resolveOccurrence(ref);
    return { occasionKey: o.custom ? null : o.key, customOccasionId: o.customId ? BigInt(o.customId) : null, occasionDate: new Date(`${o.date}T00:00:00.000Z`) };
  }

  private async rowOrThrow(id: string): Promise<Row> {
    const row = await this.prisma.socialPost.findUnique({ where: { id: parseId(id) }, include: INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy bài mạng xã hội');
    return row;
  }

  private sourceOf(row: Row): CreateSocialPostInput['source'] | { kind: 'POST'; postId: string | null } | { kind: 'EVENT'; eventId: string | null } {
    if (row.sourceKind === 'POST') return { kind: 'POST', postId: row.postId?.toString() ?? null };
    if (row.sourceKind === 'EVENT') return { kind: 'EVENT', eventId: row.eventId?.toString() ?? null };
    return { kind: 'FREE' };
  }

  private sourceTitle(row: Row): string {
    return row.post?.title ?? row.event?.title ?? 'bài tự do';
  }

  private toDto(r: Row): SocialPostDto {
    const status = r.status as SocialStatus;
    const editable = status === 'DRAFT' || (status === 'SCHEDULED' && !!r.publishAt && r.publishAt.getTime() - Date.now() >= SOCIAL_EDIT_LOCK_MINUTES * 60_000);
    return {
      id: r.id.toString(),
      source: {
        kind: r.sourceKind,
        id: r.postId?.toString() ?? r.eventId?.toString() ?? null,
        title: r.post?.title ?? r.event?.title ?? null,
        date: (r.post?.publishedAt ?? r.post?.publishAt ?? r.event?.startAt)?.toISOString() ?? null,
        url: r.post ? `${this.webOrigin}/tin-tuc/${r.post.slug}` : r.event ? `${this.webOrigin}/lich-su-kien` : null,
        status: r.post?.status ?? null,
      },
      template: r.template as SocialCardTemplate,
      cardFields: r.cardFields as unknown as SocialCardFields,
      cardMotif: r.cardMotif,
      occasion: this.occasionDto(r),
      cardMediaId: r.cardMediaId?.toString() ?? null,
      cardUrl: mediaUrl(this.storage, r.cardMedia),
      photos: r.media.map((m) => ({ mediaId: m.mediaId.toString(), url: this.storage.publicUrl(m.media.storageKey), width: m.media.width, height: m.media.height })),
      publishAt: r.publishAt?.toISOString() ?? null,
      status,
      createdByName: r.creator.fullName,
      scheduledByName: r.scheduler?.fullName ?? null,
      scheduledAt: r.scheduledAt?.toISOString() ?? null,
      cancelReason: r.cancelReason,
      updatedAt: r.updatedAt.toISOString(),
      targets: r.targets.map((t) => ({
        channel: t.channel,
        mode: t.mode,
        title: t.title,
        text: t.text,
        status: t.status as SocialStatus,
        attempts: t.attempts,
        externalUrl: t.externalUrl,
        publishedAt: t.publishedAt?.toISOString() ?? null,
        lastError: t.lastError,
        doneByName: t.doer?.fullName ?? null,
      })),
      canEdit: editable,
      canSchedule: status === 'DRAFT' || status === 'SCHEDULED',
      canCancel: r.targets.some((t) => t.status === 'SCHEDULED' || t.status === 'DRAFT'),
    };
  }

  private occasionDto(r: Row): SocialPostDto['occasion'] {
    if (!r.occasionDate) return null;
    const date = r.occasionDate.toISOString().slice(0, 10);
    if (r.occasionKey) {
      const o = builtinOccasion(r.occasionKey);
      return { key: r.occasionKey, occasionKey: r.occasionKey, customId: null, date, name: o?.name ?? r.occasionKey, tone: o?.tone ?? 'celebrate' };
    }
    if (r.customOccasion) {
      return { key: `custom:${r.customOccasion.id}`, occasionKey: null, customId: r.customOccasion.id.toString(), date, name: r.customOccasion.title, tone: r.customOccasion.tone === 'solemn' ? 'solemn' : 'celebrate' };
    }
    return null;
  }

  // Audit: kênh, nguồn, giờ, độ dài chữ, số ảnh – không chép chữ.
  private auditParams(r: Row): Record<string, unknown> {
    return {
      source: r.sourceKind,
      postId: r.postId?.toString() ?? null,
      eventId: r.eventId?.toString() ?? null,
      channels: r.targets.map((t) => t.channel),
      textLength: Object.fromEntries(r.targets.map((t) => [t.channel, t.text.length])),
      photos: r.media.length,
      publishAt: r.publishAt?.toISOString() ?? null,
      occasion: r.occasionKey ?? (r.customOccasionId ? `custom:${r.customOccasionId}` : null),
    };
  }

  private record(actor: AuthUser, action: string, id: bigint, ip: string | undefined, channel: AuditChannel, params: Record<string, unknown>) {
    return this.audit.record({ userId: actor.id, channel, action, targetType: 'social_post', targetId: id.toString(), params, ok: true, ip });
  }
}
