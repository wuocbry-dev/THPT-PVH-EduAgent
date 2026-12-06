import { ConflictException, Injectable, Logger, type OnApplicationBootstrap, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  addIsoDays,
  type OccasionOccurrence,
  PORTAL_INFO,
  portalSections,
  portalsFor,
  type Role,
  SOCIAL_AI_PER_HOUR,
  SOCIAL_FREE_TEXT_MAX,
  SOCIAL_OCCASION_DRAFTS_PER_DAY,
  type SocialAiTextResultDto,
  type SocialChannel,
  type SocialPrepareResultDto,
  type SocialSuggestionStage,
  type SocialTextVariant,
  vnDateOf,
} from '@pvh/shared';
import { HttpException, HttpStatus } from '@nestjs/common';
import { describeError } from '../../common/logging/log-format.js';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { defang } from '../../common/utils/defang.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { isPublicHttps } from '../../common/utils/public-url.js';
import { sanitizeErrorMessage } from '../../common/utils/sanitize-error.js';
import type { Env } from '../../config/env.validation.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { JOB_SOCIAL_OCCASIONS, SCHEDULER_SOCIAL_OCCASIONS, SOCIAL_OCCASIONS_CRON, SOCIAL_QUEUE } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AgentBlockedException } from '../agent/agent-guard.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { BriefSourcesService } from '../brief-sources/brief-sources.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { TelegramBotService } from '../telegram/telegram-bot.service.js';
import { prepareSchema } from './dto/social-occasions.dto.js';
import { parseOr400 } from './social-accounts.service.js';
import { SocialCardsService } from './social-cards.service.js';
import { occasionInfo, occasionRefKey, reminderTargets } from './social-occasion-rules.js';
import { SocialOccasionsService } from './social-occasions.service.js';
import { SocialPostsService } from './social-posts.service.js';
import { SocialWriterService, WriterParseError } from './social-writer.service.js';

const DAY_SEC = 24 * 3600;
const dateOnly = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

// Tác nhân hệ thống soạn nháp chạy nền (không vai trò, không quyền; audit userId rỗng). Nháp chỉ thành bài khi một người có
// social:publish bấm "Dùng nháp này"/"Chuẩn bị bài" – lúc đó mọi kiểm tra chạy với quyền của người bấm.
export const SOCIAL_OCCASION_ACTOR: AuthUser = { id: '', email: null, fullName: 'Trợ lý mạng xã hội', roles: [], permissions: [], mustChangePassword: false };

interface StoredDraft {
  variants: SocialTextVariant[];
  cards: SocialAiTextResultDto['cards'];
  droppedCards: number;
}

// Bước 55 – nháp theo dịp:
//  - "Chuẩn bị bài" (POST /social/occasions/prepare): dùng nháp READY (một lần, cập nhật có điều kiện READY → USED) hoặc gọi AI
//    ngay (nguồn social_draft, tính SOCIAL_AI_PER_HOUR) → tạo social_posts DRAFT của người bấm, nguồn tự do, gắn dịp.
//    KHÔNG BAO GIỜ hẹn giờ hay đăng.
//  - Job `social-occasions` 06:00 (hàng đợi social, khi AGENT_PROACTIVE_ENABLED): dịp đang bật rơi đúng hôm nay + 7 và hôm
//    nay + 1, chưa có bài hẹn/đăng, chưa có nháp cùng mốc → AI soạn nháp (nguồn social_occasion, trần chạy tự động, tối đa
//    SOCIAL_OCCASION_DRAFTS_PER_DAY nháp/ngày) → nhắc mỗi người có social:publish một tin. AI bị chặn/lỗi → FAILED, vẫn nhắc.
//  - Bản tin sáng: mục "Dịp sắp tới (7 ngày)" (chỉ tên + ngày).
@Injectable()
export class SocialOccasionDraftsService implements OnModuleInit, OnApplicationBootstrap {
  private readonly logger = new Logger(SocialOccasionDraftsService.name);
  private readonly webOrigin: string;
  private readonly jobsEnabled: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly occasions: SocialOccasionsService,
    private readonly social: SocialPostsService,
    private readonly cards: SocialCardsService,
    private readonly writer: SocialWriterService,
    private readonly limits: RateLimitService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly telegram: TelegramBotService,
    private readonly audit: AuditLogService,
    private readonly queue: QueueService,
    private readonly briefSources: BriefSourcesService,
    config: ConfigService<Env, true>,
  ) {
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true }).replace(/\/+$/, '');
    this.jobsEnabled = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
  }

  onModuleInit(): void {
    this.briefSources.register(async (user, now) => ({ upcomingOccasions: await this.occasions.upcoming(user, now) }));
  }

  async onApplicationBootstrap(): Promise<void> {
    if (this.jobsEnabled) await this.queue.upsertCron(SOCIAL_QUEUE, SCHEDULER_SOCIAL_OCCASIONS, SOCIAL_OCCASIONS_CRON, JOB_SOCIAL_OCCASIONS, {});
  }

  // ───────────── Chuẩn bị bài ─────────────

  async prepare(actor: AuthUser, body: unknown, ip?: string): Promise<SocialPrepareResultDto> {
    assertPermission(actor, 'social:publish');
    const input = parseOr400(prepareSchema, body);
    const occurrence = await this.occasions.resolveOccurrence(input);
    const key = { occasionKey: occurrence.custom ? null : occurrence.key, customOccasionId: occurrence.customId ? BigInt(occurrence.customId) : null, occursOn: dateOnly(occurrence.date) };
    const channels = await this.allowedChannels(input.channels);

    // 1) Nháp soạn sẵn: chỉ định (suggestionId) hoặc nháp READY gần ngày nhất (D1 trước D7).
    let suggestion = input.suggestionId
      ? await this.prisma.socialOccasionSuggestion.findFirst({ where: { id: parseId(input.suggestionId), ...key } })
      : await this.prisma.socialOccasionSuggestion.findFirst({ where: { ...key, status: 'READY' }, orderBy: [{ stage: 'desc' }, { id: 'desc' }] });
    if (input.suggestionId && !suggestion) throw new ConflictException('Nháp không thuộc dịp này');
    if (suggestion && suggestion.status !== 'READY') {
      if (input.suggestionId) {
        throw new ConflictException(
          suggestion.status === 'USED'
            ? `Nháp này đã được dùng${suggestion.socialPostId ? ` (bài mạng xã hội #${suggestion.socialPostId})` : ''}; mở bài đó để sửa`
            : 'Nháp này không còn dùng được',
        );
      }
      suggestion = null;
    }
    if (suggestion) {
      // Cập nhật có điều kiện: hai người bấm cùng lúc chỉ một người dùng được nháp.
      const { count } = await this.prisma.socialOccasionSuggestion.updateMany({ where: { id: suggestion.id, status: 'READY' }, data: { status: 'USED', usedBy: BigInt(actor.id) } });
      if (!count) throw new ConflictException('Nháp vừa được người khác dùng; tải lại lịch để xem bài đã tạo');
    }

    try {
      let draft: StoredDraft;
      if (suggestion) {
        draft = suggestion.draft as unknown as StoredDraft;
      } else {
        const { count } = await this.limits.increment('social-ai', actor.id, 3600);
        if (count > SOCIAL_AI_PER_HOUR) throw new HttpException(`Mỗi giờ chỉ nhờ AI viết giúp được ${SOCIAL_AI_PER_HOUR} lần. Thử lại sau ít phút.`, HttpStatus.TOO_MANY_REQUESTS);
        const r = await this.generateFor(actor, 'social_draft', 'web', occurrence, channels).catch((err) => {
          if (err instanceof WriterParseError) throw new HttpException(err.message, HttpStatus.BAD_GATEWAY);
          throw err;
        });
        draft = { variants: r.variants, cards: r.cards, droppedCards: r.droppedCards };
      }
      const post = await this.createDraftPost(actor, occurrence, draft, channels, ip);
      if (suggestion) await this.prisma.socialOccasionSuggestion.update({ where: { id: suggestion.id }, data: { socialPostId: BigInt(post.id) } });
      await this.audit.record({
        userId: actor.id,
        channel: 'web',
        action: 'social.occasion_prepare',
        targetType: 'social_post',
        targetId: post.id,
        params: { occasion: occurrence.key, occursOn: occurrence.date, fromSuggestion: !!suggestion },
        ok: true,
        ip,
      });
      return { socialPostId: post.id, fromSuggestion: !!suggestion, droppedCards: post.droppedCards };
    } catch (err) {
      // Tạo bài lỗi sau khi đã nhận nháp → trả nháp về READY để dùng lại.
      if (suggestion) await this.prisma.socialOccasionSuggestion.updateMany({ where: { id: suggestion.id, status: 'USED', socialPostId: null }, data: { status: 'READY', usedBy: null } });
      throw err;
    }
  }

  // Bài nháp (nguồn tự do, gắn dịp) từ phương án chữ "vừa" và đặc tả ảnh hợp lệ đầu tiên vẽ được. Không hẹn, không đăng.
  private async createDraftPost(actor: AuthUser, o: OccasionOccurrence, draft: StoredDraft, channels: SocialChannel[], ip?: string): Promise<{ id: string; droppedCards: number }> {
    const variant = draft.variants.find((v) => v.length === 'medium') ?? draft.variants[0];
    if (!variant) throw new ConflictException('Nháp không có nội dung');
    let droppedCards = draft.droppedCards ?? 0;
    let card: { mediaId: string; spec: StoredDraft['cards'][number] } | null = null;
    for (const spec of draft.cards ?? []) {
      try {
        const r = await this.cards.renderAndStore(actor, { template: spec.template, fields: spec.fields, photoMediaId: spec.photoMediaId, sourcePostId: null, motif: spec.motif, tone: o.tone }, 'web');
        card = { mediaId: r.mediaId, spec };
        break;
      } catch (err) {
        droppedCards++;
        this.logger.warn(`Không vẽ được ảnh thẻ theo đặc tả của nháp dịp ${o.key}: ${describeError(err)}`);
      }
    }
    const info = occasionInfo(o);
    const dto = await this.social.create(
      actor,
      {
        source: { kind: 'FREE' },
        channels,
        facebookText: channels.includes('FACEBOOK') ? variant.facebookText : null,
        zaloTitle: channels.includes('ZALO') ? (variant.zaloTitle ?? info.name.slice(0, 150)) : null,
        zaloText: channels.includes('ZALO') ? (variant.zaloText ?? variant.facebookText) : null,
        template: card?.spec.template ?? 'occasion',
        cardFields: card?.spec.fields ?? { headline: info.name.slice(0, 70), occasion: info.name.slice(0, 60), dateLabel: info.dateLabel, ...(info.lunarLabel ? { lunarLabel: info.lunarLabel } : {}) },
        cardMediaId: card?.mediaId ?? null,
        photoMediaIds: card?.spec.photoMediaId ? [card.spec.photoMediaId] : [],
        cardMotif: card?.spec.motif ?? info.motif,
        occasion: { occasionKey: info.occasionKey, customId: info.customId, occursOn: info.date },
      },
      ip,
    );
    return { id: dto.id, droppedCards };
  }

  private async allowedChannels(wanted: SocialChannel[]): Promise<SocialChannel[]> {
    const zaloManual = (await this.settings.effective('social.zalo_manual')) !== 'false';
    const out = wanted.filter((c) => c !== 'ZALO' || zaloManual);
    return out.length ? out : ['FACEBOOK'];
  }

  private async generateFor(user: AuthUser, runSource: 'social_draft' | 'social_occasion', channel: 'web' | 'scheduler', o: OccasionOccurrence, channels: SocialChannel[]) {
    return this.writer.generate({
      user,
      runSource,
      channel,
      channels,
      mode: 'variants',
      lines: [o.note ? `Ghi chú của trường về dịp: ${o.note}` : ''].filter(Boolean),
      hint: null,
      occasion: occasionInfo(o),
      photos: [],
      profile: await this.occasions.profileDto(),
      currentText: null,
      textMax: SOCIAL_FREE_TEXT_MAX,
      fallbackTemplate: 'occasion',
    });
  }

  // ───────────── Job nhắc trước dịp ─────────────

  // Quét một lần (job 06:00 hoặc test với giờ giả). Không bao giờ tạo bài, hẹn giờ hay đăng.
  async scan(now = new Date()): Promise<{ drafted: number; failed: number; reminded: number; stoppedByLimit: boolean }> {
    const result = { drafted: 0, failed: 0, reminded: 0, stoppedByLimit: false };
    if ((await this.settings.effective('social.enabled')) === 'false') return result;
    const today = vnDateOf(now);
    const from = addIsoDays(today, 1);
    const to = addIsoDays(today, 7);
    const occurrences = await this.occasions.occurrences(from, to);
    if (!occurrences.length) return result;
    const [posts, suggestions] = await Promise.all([
      this.prisma.socialPost.findMany({
        where: { occasionDate: { gte: dateOnly(from), lte: dateOnly(to) }, status: { in: ['SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'REMINDED'] } },
        select: { occasionKey: true, customOccasionId: true, occasionDate: true },
      }),
      this.prisma.socialOccasionSuggestion.findMany({ where: { occursOn: { gte: dateOnly(from), lte: dateOnly(to) } }, select: { occasionKey: true, customOccasionId: true, occursOn: true, stage: true } }),
    ]);
    const postKeys = new Set(posts.map((p) => `${occasionRefKey(p.occasionKey, p.customOccasionId)}|${p.occasionDate ? isoDay(p.occasionDate) : ''}`));
    const suggestionKeys = new Set(suggestions.map((s) => `${occasionRefKey(s.occasionKey, s.customOccasionId)}|${isoDay(s.occursOn)}|${s.stage}`));
    const targets = reminderTargets(today, occurrences, {
      hasPost: (k, d) => postKeys.has(`${k}|${d}`),
      hasSuggestion: (k, d, stage) => suggestionKeys.has(`${k}|${d}|${stage}`),
    });
    if (!targets.length) return result;
    const recipients = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', roles: { some: { role: { permissions: { some: { permission: { code: 'social:publish' } } } } } } },
      select: { id: true, telegramChatId: true, roles: { select: { role: { select: { code: true } } } } },
    });
    const channels = await this.allowedChannels(['FACEBOOK', 'ZALO']);
    for (const { occurrence, stage } of targets) {
      const { count } = await this.limits.increment('social-occasion-draft', today, DAY_SEC);
      if (count > SOCIAL_OCCASION_DRAFTS_PER_DAY) {
        result.stoppedByLimit = true;
        this.logger.warn(`Đã đủ ${SOCIAL_OCCASION_DRAFTS_PER_DAY} nháp theo dịp trong ngày ${today}; các dịp còn lại không soạn nháp, không nhắc hôm nay`);
        break;
      }
      let data: Prisma.SocialOccasionSuggestionUncheckedCreateInput;
      const base = { occasionKey: occurrence.custom ? null : occurrence.key, customOccasionId: occurrence.customId ? BigInt(occurrence.customId) : null, occursOn: dateOnly(occurrence.date), stage };
      try {
        const r = await this.generateFor(SOCIAL_OCCASION_ACTOR, 'social_occasion', 'scheduler', occurrence, channels);
        const draft: StoredDraft = { variants: r.variants, cards: r.cards, droppedCards: r.droppedCards };
        data = { ...base, status: 'READY', draft: draft as unknown as Prisma.InputJsonValue };
      } catch (err) {
        const reason = err instanceof AgentBlockedException ? 'Trợ lý AI đang tắt hoặc đã chạm trần chi phí chạy tự động' : err instanceof WriterParseError ? 'Trợ lý AI trả nháp sai định dạng' : 'Trợ lý AI không soạn được nháp';
        this.logger.warn(`Nháp theo dịp ${occurrence.key} (${occurrence.date}, ${stage}): ${sanitizeErrorMessage(describeError(err))}`);
        data = { ...base, status: 'FAILED', failReason: reason };
      }
      try {
        await this.prisma.socialOccasionSuggestion.create({ data });
      } catch (err) {
        if (isUniqueViolation(err)) continue; // lượt quét khác đã soạn mốc này: không nhắc lần hai
        throw err;
      }
      if (data.status === 'READY') result.drafted++;
      else result.failed++;
      result.reminded += await this.remind(recipients, occurrence, stage, data.status === 'READY');
    }
    return result;
  }

  // Mỗi người có social:publish một tin: tên dịp, ngày, có nháp hay chưa + liên kết "Xem nháp" (lịch nội dung đúng ngày).
  private async remind(
    recipients: { id: bigint; telegramChatId: string | null; roles: { role: { code: string } }[] }[],
    o: OccasionOccurrence,
    stage: SocialSuggestionStage,
    ready: boolean,
  ): Promise<number> {
    const when = stage === 'D1' ? 'Ngày mai' : 'Còn 7 ngày nữa là';
    const title = `${stage === 'D1' ? 'Ngày mai' : 'Còn 7 ngày'}: ${o.name}`.slice(0, 200);
    const body = `${when} ${o.name} (${dmy(o.date)}${o.lunarLabel ? `, ${o.lunarLabel}` : ''}). ${
      ready ? 'Đã có nháp bài mạng xã hội soạn sẵn.' : 'Chưa soạn được nháp; bấm "Chuẩn bị bài" để AI viết.'
    } Nháp chỉ là nháp: chưa hẹn giờ, chưa đăng.`;
    let sent = 0;
    for (const r of recipients) {
      const url = this.calendarUrl(r.roles.map((x) => x.role.code as Role), o.date);
      try {
        if (r.telegramChatId && this.telegram.enabled) {
          const text = defang(`${title}\n${body}`);
          if (isPublicHttps(url)) await this.telegram.sendWithButtons(r.telegramChatId, text, [{ text: ready ? 'Xem nháp' : 'Mở lịch nội dung', url }]);
          else await this.telegram.sendText(r.telegramChatId, text);
        } else {
          await this.notifications.notify([{ userId: r.id.toString(), title, body: `${body} Xem: ${url}` }], 'web');
        }
        sent++;
      } catch (err) {
        this.logger.error(`Không gửi được nhắc dịp ${o.key}: ${describeError(err)}`);
        await this.notifications.notify([{ userId: r.id.toString(), title, body: `${body} Xem: ${url}` }], 'web').catch(() => undefined);
        sent++;
      }
    }
    return sent;
  }

  calendarUrl(roles: Role[], date: string): string {
    const portal = portalsFor(roles).find((p) => portalSections(p).includes('lich-noi-dung')) ?? (roles.includes('EDITOR') && !roles.includes('PRINCIPAL') ? 'bien-tap' : 'bgh');
    return `${this.webOrigin}${PORTAL_INFO[portal].path}/lich-noi-dung?ngay=${date}`;
  }
}
