import { Inject, Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy, type OnModuleInit } from '@nestjs/common';
import { SOCIAL_CHANNEL_NAMES, SOCIAL_REMIND_EXPIRE_HOURS, SOCIAL_STUCK_MINUTES, SOCIAL_WEB_WAIT_MINUTES, type SocialChannel } from '@pvh/shared';
import { Worker, type Job } from 'bullmq';
import { describeError } from '../../common/logging/log-format.js';
import { sanitizeErrorMessage } from '../../common/utils/sanitize-error.js';
import { defang } from '../../common/utils/defang.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { JOB_SOCIAL_OCCASIONS, JOB_SOCIAL_PUBLISH, JOB_SOCIAL_SWEEP, SCHEDULER_SOCIAL_SWEEP, SOCIAL_QUEUE } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { MonitoringAlertsService } from '../monitoring/monitoring-alerts.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { PostsService } from '../posts/posts.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { TelegramBotService } from '../telegram/telegram-bot.service.js';
import { isPublicHttps } from '../../common/utils/public-url.js';
import { SOCIAL_CHANNEL, SocialChannelError, UNCERTAIN_MESSAGE, type SocialChannelDriver } from './channels/social-channel.js';
import { SOCIAL_TOKEN_ALERT_KEY, SocialAccountsService } from './social-accounts.service.js';
import { SocialOccasionDraftsService } from './social-occasion-drafts.service.js';
import { SocialPostsService } from './social-posts.service.js';
import { publishDecision, sourceKindOf } from './social-rules.js';
import { EventsService } from '../events/events.service.js';

const MAX_ATTEMPTS = 3;
const BACKOFF_BASE_MS = 30_000;
const vnDayKey = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const vnTime = (d: Date) =>
  d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric', hour12: false });

const TARGET_INCLUDE = {
  socialPost: {
    include: {
      post: { select: { status: true, title: true } },
      event: { select: { audience: true, title: true } },
      cardMedia: { select: { id: true, storageKey: true, size: true, mimeType: true } },
      media: { orderBy: { position: 'asc' as const }, include: { media: { select: { storageKey: true, size: true, mimeType: true } } } },
    },
  },
} as const;

// Bước 54 – MỘT đường đăng: hàng đợi `social` (concurrency 1). Job `social-publish` đúng giờ + `social-sweep` mỗi phút (đăng
// bù, thử lại có giãn cách, bài kẹt PUBLISHING > 10 phút → lỗi, Zalo chờ đăng tay > 72 giờ → bỏ qua). Nhận việc bằng cập nhật
// có điều kiện (SCHEDULED → PUBLISHING/REMINDED) nên job đúng giờ và quét bù chạy cùng lúc vẫn chỉ đăng MỘT lần. Không bao giờ
// tự thử lại khi không chắc bài đã lên Fanpage. Mọi lần bỏ qua/lỗi đều báo người hẹn kèm lý do.
@Injectable()
export class SocialPublisherService implements OnModuleInit, OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(SocialPublisherService.name);
  private worker?: Worker;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly limits: RateLimitService,
    private readonly storage: StorageService,
    private readonly audit: AuditLogService,
    private readonly alerts: MonitoringAlertsService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    private readonly telegram: TelegramBotService,
    private readonly posts: PostsService,
    private readonly events: EventsService,
    private readonly accounts: SocialAccountsService,
    private readonly social: SocialPostsService,
    private readonly occasionDrafts: SocialOccasionDraftsService,
    @Inject(SOCIAL_CHANNEL) private readonly channel: SocialChannelDriver,
  ) {}

  // Nối các sự kiện của phần lõi với trung tâm giám sát và bài viết web (phần lõi không phụ thuộc hai module này).
  onModuleInit(): void {
    this.accounts.onTokenBroken((name, reason) =>
      this.alerts.open('social_token', SOCIAL_TOKEN_ALERT_KEY, `Fanpage ${name} cần kết nối lại`, `${reason}. Quản trị vào Kết nối mạng xã hội để dán mã mới.`),
    );
    this.accounts.onTokenRestored((name) => this.alerts.resolveByKey(SOCIAL_TOKEN_ALERT_KEY, name ? { title: `Fanpage ${name} đã hoạt động lại` } : undefined));
    this.posts.onRemoved((postId) => this.onWebPostRemoved(postId));
    this.events.onRemoved((eventId) => this.onEventRemoved(eventId));
  }

  async onApplicationBootstrap(): Promise<void> {
    const connection = this.queue.workerConnection();
    if (!connection) return;
    this.worker = new Worker(SOCIAL_QUEUE, (job) => this.handle(job), { connection, prefix: this.queue.prefix, concurrency: 1 });
    this.worker.on('error', (err) => this.logger.error(`Worker ${SOCIAL_QUEUE}: ${describeError(err)}`));
    await this.queue.upsertCron(SOCIAL_QUEUE, SCHEDULER_SOCIAL_SWEEP, '* * * * *', JOB_SOCIAL_SWEEP, {});
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  private async handle(job: Job): Promise<unknown> {
    if (job.name === JOB_SOCIAL_PUBLISH) {
      const { postId, channel } = job.data as { postId: string; channel: SocialChannel };
      return this.publishTarget(postId, channel);
    }
    if (job.name === JOB_SOCIAL_SWEEP) return this.sweep();
    if (job.name === JOB_SOCIAL_OCCASIONS) return this.occasionDrafts.scan(); // bước 55
    return null;
  }

  // Quét mỗi phút. `now` truyền vào được để test.
  async sweep(now = new Date()): Promise<{ published: number; stuck: number; expired: number }> {
    // Bài kẹt PUBLISHING (máy chủ tắt giữa chừng): không chắc đã lên → lỗi, không thử lại.
    const stuck = await this.prisma.socialPostTarget.findMany({
      where: { status: 'PUBLISHING', updatedAt: { lt: new Date(now.getTime() - SOCIAL_STUCK_MINUTES * 60_000) } },
      select: { socialPostId: true, channel: true },
    });
    for (const t of stuck) {
      const { count } = await this.prisma.socialPostTarget.updateMany({ where: { socialPostId: t.socialPostId, channel: t.channel, status: 'PUBLISHING' }, data: { status: 'FAILED', lastError: UNCERTAIN_MESSAGE } });
      if (count) await this.finish(t.socialPostId, t.channel, false, UNCERTAIN_MESSAGE);
    }
    // Zalo chờ đăng tay quá 72 giờ.
    const expired = await this.prisma.socialPostTarget.findMany({
      where: { status: 'REMINDED', updatedAt: { lt: new Date(now.getTime() - SOCIAL_REMIND_EXPIRE_HOURS * 3600_000) } },
      select: { socialPostId: true, channel: true },
    });
    for (const t of expired) {
      const reason = `Không ai đánh dấu đã đăng Zalo sau ${SOCIAL_REMIND_EXPIRE_HOURS} giờ`;
      await this.prisma.socialPostTarget.updateMany({ where: { socialPostId: t.socialPostId, channel: t.channel, status: 'REMINDED' }, data: { status: 'SKIPPED', lastError: reason } });
      await this.social.syncStatus(t.socialPostId);
    }
    // Tới giờ (đăng bù, thử lại sau giãn cách mũ theo số lần đã thử).
    const due = await this.prisma.socialPostTarget.findMany({
      where: { status: 'SCHEDULED', socialPost: { publishAt: { lte: now } } },
      select: { socialPostId: true, channel: true, attempts: true, updatedAt: true },
      orderBy: [{ socialPostId: 'asc' }, { channel: 'asc' }],
      take: 50,
    });
    let published = 0;
    for (const t of due) {
      if (t.attempts > 0 && now.getTime() - t.updatedAt.getTime() < BACKOFF_BASE_MS * 2 ** (t.attempts - 1)) continue;
      try {
        if ((await this.publishTarget(t.socialPostId.toString(), t.channel, now)) === 'published') published++;
      } catch (err) {
        this.logger.error(`Quét bù mạng xã hội: lỗi ở bài ${t.socialPostId} (${t.channel}): ${describeError(err)}`);
      }
    }
    return { published, stuck: stuck.length, expired: expired.length };
  }

  // Một kênh của một bài tới giờ. Trả 'published' | 'reminded' | 'skipped' | 'failed' | 'retry' | 'wait' | 'taken'.
  async publishTarget(postId: string, channel: SocialChannel, now = new Date()): Promise<string> {
    const t = await this.prisma.socialPostTarget.findUnique({ where: { socialPostId_channel: { socialPostId: BigInt(postId), channel } }, include: TARGET_INCLUDE });
    if (!t || t.status !== 'SCHEDULED' || !t.socialPost.publishAt || t.socialPost.publishAt > now) return 'taken';
    const sp = t.socialPost;
    const [enabled, lateMax, dailyMax, zaloManual] = await Promise.all([
      this.settings.effective('social.enabled'),
      this.settings.effective('social.late_max_minutes'),
      this.settings.effective('social.daily_max'),
      this.settings.effective('social.zalo_manual'),
    ]);
    const account = channel === 'FACEBOOK' ? await this.accounts.activeFacebook() : null;
    const dayKey = `${channel}:${vnDayKey(now)}`;
    const decision = publishDecision({
      now,
      publishAt: sp.publishAt!,
      lateMaxMinutes: Number(lateMax) || 120,
      enabled: enabled === 'true' && (channel === 'FACEBOOK' || zaloManual !== 'false'),
      accountActive: channel === 'FACEBOOK' ? account !== null : null,
      source: { kind: sourceKindOf(sp), webStatus: sp.post?.status ?? null, eventSchoolWide: sp.event ? sp.event.audience === 'SCHOOL' : undefined },
      dailyCount: (await this.limits.peek('social-day', dayKey)).count,
      dailyMax: Number(dailyMax) || 5,
      webWaitMinutes: SOCIAL_WEB_WAIT_MINUTES,
    });
    if (decision.action === 'wait') return 'wait';
    if (decision.action === 'skip') {
      const { count } = await this.prisma.socialPostTarget.updateMany({ where: { socialPostId: t.socialPostId, channel: t.channel, status: 'SCHEDULED' }, data: { status: 'SKIPPED', lastError: decision.reason } });
      if (count) await this.finish(sp.id, channel, false, decision.reason, 'skip');
      return 'skipped';
    }
    // Nhận việc có điều kiện: chỉ một lượt (job đúng giờ hay quét bù) đi tiếp.
    const next = channel === 'FACEBOOK' ? 'PUBLISHING' : 'REMINDED';
    const claimed = await this.prisma.socialPostTarget.updateMany({ where: { socialPostId: t.socialPostId, channel: t.channel, status: 'SCHEDULED' }, data: { status: next, attempts: { increment: 1 } } });
    if (claimed.count === 0) return 'taken';
    await this.limits.increment('social-day', dayKey, 2 * 86_400);
    await this.social.syncStatus(sp.id);

    if (channel === 'ZALO') {
      await this.remindZalo(sp.id, sp.scheduledBy, t.title ?? '', t.text, sp.cardMedia);
      await this.recordPublish(sp.id, channel, true, { manual: true });
      return 'reminded';
    }

    try {
      const photos = await this.photoBytes([sp.cardMedia, ...sp.media.map((m) => m.media)]);
      const result = await this.channel.publish({ pageId: account!.pageId, token: account!.token, message: t.text, photos });
      await this.prisma.socialPostTarget.update({ where: { socialPostId_channel: { socialPostId: t.socialPostId, channel: t.channel } }, data: { status: 'PUBLISHED', externalId: result.externalId, externalUrl: result.url, publishedAt: new Date(), lastError: null } });
      await this.finish(sp.id, channel, true, null, 'done', result.url);
      return 'published';
    } catch (err) {
      const kind = err instanceof SocialChannelError ? err.kind : 'uncertain';
      const message = sanitizeErrorMessage(err instanceof SocialChannelError ? err.message : UNCERTAIN_MESSAGE).slice(0, 500);
      if (kind === 'retry' && t.attempts + 1 < MAX_ATTEMPTS) {
        // Thử lại: về SCHEDULED, lượt quét sau (giãn cách mũ) đăng lại. Chưa có bài nào lên nên an toàn.
        await this.prisma.socialPostTarget.update({ where: { socialPostId_channel: { socialPostId: t.socialPostId, channel: t.channel } }, data: { status: 'SCHEDULED', lastError: message } });
        await this.social.syncStatus(sp.id);
        return 'retry';
      }
      await this.prisma.socialPostTarget.update({ where: { socialPostId_channel: { socialPostId: t.socialPostId, channel: t.channel } }, data: { status: 'FAILED', lastError: message } });
      if (kind === 'auth') await this.accounts.markNeedsReconnect(message);
      await this.finish(sp.id, channel, false, message);
      return 'failed';
    }
  }

  // Bài web bị gỡ/xoá: huỷ bài mạng xã hội đang hẹn, báo người hẹn; bài đã lên Facebook thì không tự gỡ, chỉ nhắc.
  private async onWebPostRemoved(postId: bigint): Promise<void> {
    const { cancelled, published } = await this.social.onSourceRemoved({ postId }, 'Bài trên website đã gỡ');
    for (const c of cancelled) {
      if (!c.scheduledBy) continue;
      await this.notifyUser(c.scheduledBy, `Đã huỷ bài mạng xã hội #${c.id}`, 'Bài trên website đã gỡ nên bài hẹn đăng Facebook/Zalo của bài này đã được huỷ.', c.id);
    }
    for (const p of published) {
      if (!p.scheduledBy) continue;
      await this.notifyUser(p.scheduledBy, `Bài trên website đã gỡ – bài Facebook #${p.id} vẫn còn`, 'Hệ thống không tự gỡ bài trên Fanpage. Mở trang bài mạng xã hội và bấm "Gỡ trên Facebook" nếu cần.', p.id);
    }
  }

  // Sự kiện bị xoá: huỷ bài đang hẹn, báo người hẹn.
  private async onEventRemoved(eventId: bigint): Promise<void> {
    const { cancelled } = await this.social.onSourceRemoved({ eventId }, 'Sự kiện nguồn đã bị xoá');
    for (const c of cancelled) {
      if (c.scheduledBy) await this.notifyUser(c.scheduledBy, `Đã huỷ bài mạng xã hội #${c.id}`, 'Sự kiện nguồn đã bị xoá nên bài hẹn đăng Facebook/Zalo về sự kiện này đã được huỷ.', c.id);
    }
  }

  private async remindZalo(id: bigint, userId: bigint | null, title: string, text: string, card: { storageKey: string; size: bigint } | null): Promise<void> {
    if (!userId) return;
    const { chatId, url } = await this.recipient(userId, id);
    const body = `Tới giờ đăng Zalo bài #${id}. Chép chữ, tải ảnh rồi đăng lên Zalo OA của trường, xong bấm "Đã đăng lên Zalo".`;
    if (chatId && this.telegram.enabled) {
      try {
        const image = card ? await this.storage.readHead(card.storageKey, Number(card.size)) : null;
        const buttons = isPublicHttps(url) ? [{ text: 'Mở trang', url }] : [];
        if (image) await this.telegram.sendPhoto(chatId, image, defang(`Zalo: ${title}`), buttons);
        await this.telegram.sendText(chatId, defang(`${title}\n\n${text}`));
        if (!image && buttons.length) await this.telegram.sendWithButtons(chatId, body, buttons);
        return;
      } catch (err) {
        // Lỗi Telegram chỉ ghi log; vẫn còn thông báo trên web.
        this.logger.error(`Không gửi được nhắc Zalo qua Telegram: ${describeError(err)}`);
      }
    }
    await this.notifications.notify([{ userId, title: `Tới giờ đăng Zalo: ${title.slice(0, 120)}`, body: `${body} Xem: ${url}` }], 'web');
  }

  private async photoBytes(items: ({ storageKey: string; size: bigint; mimeType: string } | null)[]): Promise<{ bytes: Buffer; mime: string }[]> {
    const out: { bytes: Buffer; mime: string }[] = [];
    for (const m of items) {
      if (!m) continue;
      const bytes = await this.storage.readHead(m.storageKey, Number(m.size));
      if (bytes) out.push({ bytes, mime: m.mimeType });
    }
    return out;
  }

  // Kết thúc một kênh: tính lại trạng thái chung, báo người hẹn, audit (kênh scheduler).
  private async finish(id: bigint, channel: SocialChannel, ok: boolean, reason: string | null, kind: 'done' | 'skip' | 'fail' = ok ? 'done' : 'fail', url?: string): Promise<void> {
    const row = await this.social.syncStatus(id);
    await this.recordPublish(id, channel, ok, { kind, reason });
    if (!row.scheduledBy) return;
    const name = SOCIAL_CHANNEL_NAMES[channel];
    if (ok) {
      await this.notifyUser(row.scheduledBy, `Đã đăng lên ${name}`, `Bài mạng xã hội #${id} đã lên ${name} lúc ${vnTime(new Date())}.`, id, url);
    } else {
      await this.notifyUser(row.scheduledBy, kind === 'skip' ? `Bỏ qua đăng ${name}` : `Không đăng được lên ${name}`, `Bài mạng xã hội #${id}: ${reason ?? 'lỗi không rõ'}.`, id);
    }
  }

  // Người nhận: chat Telegram (nếu đã liên kết) + đường dẫn trang quản lý đúng cổng của người đó.
  private async recipient(userId: bigint, socialPostId: bigint): Promise<{ chatId: string | null; url: string }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { telegramChatId: true, status: true, roles: { select: { role: { select: { code: true } } } } },
    });
    const roles = (user?.roles.map((r) => r.role.code) ?? []) as Parameters<SocialPostsService['manageUrl']>[1];
    return { chatId: user?.status === 'ACTIVE' ? user.telegramChatId : null, url: this.social.manageUrl(socialPostId, roles?.length ? roles : undefined) };
  }

  // Telegram nếu đã liên kết (kèm nút khi địa chỉ là https công khai), không thì hộp thông báo trên web.
  private async notifyUser(userId: bigint, title: string, body: string, socialPostId: bigint, externalUrl?: string): Promise<void> {
    const { chatId, url } = await this.recipient(userId, socialPostId);
    if (chatId && this.telegram.enabled) {
      try {
        const text = defang(`${title}
${body}`);
        const buttons = [
          ...(externalUrl && isPublicHttps(externalUrl) ? [{ text: 'Mở bài', url: externalUrl }] : []),
          ...(isPublicHttps(url) ? [{ text: 'Mở trang', url }] : []),
        ];
        if (buttons.length) await this.telegram.sendWithButtons(chatId, text, buttons);
        else await this.telegram.sendText(chatId, text);
        return;
      } catch (err) {
        this.logger.error(`Không gửi được tin mạng xã hội qua Telegram: ${describeError(err)}`);
      }
    }
    await this.notifications.notify([{ userId, title, body: `${body} Xem: ${url}` }], 'web');
  }

  private recordPublish(id: bigint, channel: SocialChannel, ok: boolean, params: Record<string, unknown>) {
    return this.audit.record({ userId: null, channel: 'scheduler', action: 'social.publish', targetType: 'social_post', targetId: id.toString(), params: { channel, ...params }, ok });
  }
}
