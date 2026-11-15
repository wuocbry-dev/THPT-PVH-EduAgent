import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  EMAIL_CATEGORIES,
  EMAIL_MAX_ATTEMPTS,
  EMAIL_PAUSE_AFTER_FAILURES,
  EMAIL_SENDING_STALE_MIN,
  isEmailCategory,
  notifyAddress,
  portalLinkFor,
  retryDelayMinutes,
  smtpFailureKind,
  type Role,
} from '@pvh/shared';
import { Worker, type Job } from 'bullmq';
import { describeError } from '../../common/logging/log-format.js';
import { sanitizeErrorMessage } from '../../common/utils/sanitize-error.js';
import type { Env } from '../../config/env.validation.js';
import type { EmailDelivery } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { MailService } from '../../infrastructure/mail/mail.service.js';
import { JOB_MAIL_ADDRESS, JOB_MAIL_SEND, MAIL_QUEUE, SCHEDULER_MAIL_SWEEP } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { vnDay } from '../agent/agent-guard-rules.js';
import { MonitoringAlertsService } from '../monitoring/monitoring-alerts.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { maskEmail, unsubscribeToken } from './email-crypto.js';
import { renderNotificationEmail } from './email-template.js';

const DAY_WINDOW_SEC = 26 * 60 * 60;
const FAIL_RATE_MIN_SAMPLES = 10;

export interface SendRunResult {
  sent: number;
  failed: number;
  skipped: number;
  retried: number;
  capped: boolean;
}

// Bước 43 – gửi dần email thông báo (hàng đợi `mail`, concurrency 1; mỗi phút một lượt quét + một lượt ngay khi có thư mới).
// - Lấy thư bằng cập nhật có điều kiện QUEUED → SENDING rồi mới gọi SMTP: nhiều tiến trình cũng không gửi trùng. Kẹt ở SENDING
//   quá 10 phút (tiến trình chết) → về QUEUED, tăng attempts.
// - Trần: `mail.per_minute`, `mail.daily_max` (không vượt MAIL_PER_MINUTE/MAIL_DAILY_MAX). Trần ngày đếm LÚC GỬI THẬT (thư
//   SKIPPED không tính); chạm trần → thư chờ sang hôm sau + cảnh báo `mail_quota`.
// - Quá `expires_at` mà chưa gửi (dời vì trần/giờ yên lặng) → SKIPPED, không gửi nhắc sau khi sự kiện đã diễn ra.
// - Lỗi tạm thời thử lại tối đa 3 lần (giãn cách tăng dần); lỗi vĩnh viễn (SMTP 5xx) tăng email_fail_count, đủ 3 lần thì tạm
//   ngừng gửi tới người đó và báo họ trên web. Tỉ lệ lỗi cao trong 1 giờ → cảnh báo `mail_failing`.
// - Nhiều nhắc sự kiện của cùng một người tới giờ cùng lượt → MỘT thư liệt kê hết.
// Không bao giờ ghi địa chỉ email hay nội dung thư vào log/audit.
@Injectable()
export class EmailSenderService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(EmailSenderService.name);
  private worker?: Worker;
  private running: Promise<SendRunResult> | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly settings: SettingsService,
    private readonly limits: RateLimitService,
    private readonly queue: QueueService,
    private readonly alerts: MonitoringAlertsService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const connection = this.queue.workerConnection();
    if (!connection) return;
    this.worker = new Worker(MAIL_QUEUE, (job) => this.handle(job), { connection, prefix: this.queue.prefix, concurrency: 1 });
    this.worker.on('error', (err) => this.logger.error(`Worker ${MAIL_QUEUE}: ${describeError(err)}`));
    await this.queue.upsertCron(MAIL_QUEUE, SCHEDULER_MAIL_SWEEP, '* * * * *', JOB_MAIL_SEND, {});
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  private addressHandler?: (data: Record<string, unknown>) => Promise<void>;

  // Thư xác minh hàng loạt (ADMIN) đi qua cùng hàng đợi; dịch vụ địa chỉ đăng ký hàm gửi.
  onAddressJob(handler: (data: Record<string, unknown>) => Promise<void>): void {
    this.addressHandler = handler;
  }

  private async handle(job: Job): Promise<unknown> {
    if (job.name === JOB_MAIL_ADDRESS) return this.addressHandler?.(job.data as Record<string, unknown>);
    if (job.name === JOB_MAIL_SEND) return this.runOnce();
    return null;
  }

  async limitsNow(): Promise<{ perMinute: number; dailyMax: number }> {
    const [perMinute, dailyMax] = await Promise.all([this.settings.effective('mail.per_minute'), this.settings.effective('mail.daily_max')]);
    return {
      perMinute: Math.max(1, Math.min(Number(perMinute) || 1, this.config.get('MAIL_PER_MINUTE', { infer: true }))),
      dailyMax: Math.max(1, Math.min(Number(dailyMax) || 1, this.config.get('MAIL_DAILY_MAX', { infer: true }))),
    };
  }

  async sentToday(now = new Date()): Promise<number> {
    return (await this.limits.peek('mail-day', vnDay(now))).count;
  }

  // Một lượt gửi. Các lần gọi trong cùng tiến trình chạy NỐI TIẾP (lượt đang chạy có thể đã đọc danh sách trước khi thư mới
  // được tạo, nên không trả lại kết quả của nó); bảo vệ giữa các tiến trình là cập nhật có điều kiện QUEUED → SENDING.
  runOnce(now = new Date()): Promise<SendRunResult> {
    const next = (this.running ?? Promise.resolve()).catch(() => undefined).then(() => this.run(now));
    const tracked = next.finally(() => {
      if (this.running === tracked) this.running = null;
    });
    this.running = tracked;
    return next;
  }

  private async run(now: Date): Promise<SendRunResult> {
    const result: SendRunResult = { sent: 0, failed: 0, skipped: 0, retried: 0, capped: false };
    // Tiến trình chết giữa chừng: thư kẹt ở SENDING quá 10 phút → gửi lại (tăng attempts).
    await this.prisma.emailDelivery.updateMany({
      where: { status: 'SENDING', lockedAt: { lt: new Date(now.getTime() - EMAIL_SENDING_STALE_MIN * 60_000) } },
      data: { status: 'QUEUED', lockedAt: null, attempts: { increment: 1 } },
    });
    // Quá hạn mà chưa gửi (dời vì trần ngày, giờ yên lặng, thử lại): bỏ, không gửi muộn.
    const expired = await this.prisma.emailDelivery.updateMany({
      where: { status: 'QUEUED', expiresAt: { lte: now } },
      data: { status: 'SKIPPED', error: 'Quá hạn gửi (sự kiện đã bắt đầu hoặc thông báo đã cũ)' },
    });
    result.skipped += expired.count;

    const { perMinute, dailyMax } = await this.limitsNow();
    const day = vnDay(now);
    const sentToday = await this.sentToday(now);
    const quotaKey = `mail_quota:${day}`;
    if (sentToday >= dailyMax) {
      const waiting = await this.prisma.emailDelivery.count({ where: { status: 'QUEUED', sendAfter: { lte: now } } });
      if (waiting > 0) {
        result.capped = true;
        await this.alerts.open(
          'mail_quota',
          quotaKey,
          'Email thông báo chạm trần gửi trong ngày',
          `Đã gửi ${sentToday}/${dailyMax} thư hôm nay; ${waiting} thư chờ sang ngày mai. Nâng trần ở trang Cấu hình (mail.daily_max) nếu nhà cung cấp thư cho phép.`,
        );
      }
      return result;
    }
    const budget = Math.min(perMinute, dailyMax - sentToday);
    const due = await this.prisma.emailDelivery.findMany({
      where: { status: 'QUEUED', sendAfter: { lte: now } },
      orderBy: [{ sendAfter: 'asc' }, { id: 'asc' }],
      take: budget * 5,
    });

    // Gom: mọi nhắc sự kiện (event_reminder) của cùng một người trong lượt này thành một thư; loại khác mỗi dòng một thư.
    const batches: EmailDelivery[][] = [];
    const reminders = new Map<string, EmailDelivery[]>();
    for (const row of due) {
      if (row.category === 'event_reminder' && row.refType === 'event') {
        const key = row.userId.toString();
        if (!reminders.has(key)) {
          const batch: EmailDelivery[] = [];
          reminders.set(key, batch);
          batches.push(batch);
        }
        reminders.get(key)!.push(row);
      } else {
        batches.push([row]);
      }
    }

    let sentThisRun = 0;
    for (const batch of batches) {
      if (sentThisRun >= budget) break;
      const claimed: EmailDelivery[] = [];
      for (const row of batch) {
        const { count } = await this.prisma.emailDelivery.updateMany({ where: { id: row.id, status: 'QUEUED' }, data: { status: 'SENDING', lockedAt: new Date() } });
        if (count === 1) claimed.push(row);
      }
      if (claimed.length === 0) continue;
      const outcome = await this.deliver(claimed);
      if (outcome === 'sent') {
        sentThisRun++;
        result.sent += claimed.length;
      } else if (outcome === 'skipped') result.skipped += claimed.length;
      else if (outcome === 'retry') result.retried += claimed.length;
      else result.failed += claimed.length;
    }
    await this.checkFailRate(now).catch((err) => this.logger.warn(`Không tính được tỉ lệ lỗi email: ${describeError(err)}`));
    return result;
  }

  // Gửi MỘT thư cho một nhóm dòng (cùng người nhận). Kiểm lại lúc gửi: địa chỉ còn xác minh, chưa tạm ngừng, chưa tắt loại tin.
  private async deliver(rows: EmailDelivery[]): Promise<'sent' | 'skipped' | 'retry' | 'failed'> {
    const ids = rows.map((r) => r.id);
    const first = rows[0];
    const user = await this.prisma.user.findUnique({
      where: { id: first.userId },
      select: {
        id: true,
        status: true,
        fullName: true,
        email: true,
        emailVerifiedAt: true,
        notifyEmail: true,
        notifyEmailVerifiedAt: true,
        emailPausedAt: true,
        emailFailCount: true,
        roles: { select: { role: { select: { code: true } } } },
      },
    });
    const category = isEmailCategory(first.category) ? first.category : null;
    const pref = category
      ? await this.prisma.notificationPreference.findUnique({ where: { userId_category: { userId: first.userId, category } } })
      : null;
    const address = user && user.status === 'ACTIVE' ? notifyAddress(user) : null;
    const optedOut = !!category && EMAIL_CATEGORIES[category].optOut && !EMAIL_CATEGORIES[category].managedByAgentPreferences && pref?.emailEnabled === false;
    if (!user || !address || !category || optedOut) {
      await this.prisma.emailDelivery.updateMany({
        where: { id: { in: ids } },
        data: { status: 'SKIPPED', lockedAt: null, error: !category ? 'Loại tin không hợp lệ' : optedOut ? 'Người nhận đã tắt loại tin này' : 'Không có địa chỉ đã xác minh' },
      });
      return 'skipped';
    }

    const roles = user.roles.map((r) => r.role.code as Role);
    const origin = this.config.get('WEB_ORIGIN', { infer: true }).replace(/\/+$/, '');
    const info = EMAIL_CATEGORIES[category];
    const unsubscribeUrl = info.optOut
      ? `${origin}/huy-nhan-email?token=${unsubscribeToken(this.secret(), user.id, category)}`
      : null;
    const linkPath = rows.length === 1 ? (first.linkPath ?? portalLinkFor(roles, category)) : portalLinkFor(roles, category);
    const content = renderNotificationEmail({
      recipientName: user.fullName,
      categoryName: info.name,
      reason: info.reason,
      important: rows.some((r) => r.important),
      items: rows.map((r) => ({ title: r.title, excerpt: r.excerpt })),
      subjectTitle: rows.length === 1 ? first.title : `${rows.length} sự kiện sắp diễn ra`,
      linkUrl: `${origin}${linkPath}`,
      settingsUrl: `${origin}${portalLinkFor(roles, 'settings')}`,
      unsubscribeUrl,
    });
    const headers: Record<string, string> = {};
    if (unsubscribeUrl) {
      // Huỷ nhận một chạm (RFC 8058): ứng dụng thư gửi POST tới API, không cần mở trang.
      const token = new URL(unsubscribeUrl).searchParams.get('token')!;
      headers['List-Unsubscribe'] = `<${origin}/api/public/email/unsubscribe?token=${token}>`;
      headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    }
    try {
      await this.mail.send({ to: address, ...content, headers });
      await this.prisma.emailDelivery.updateMany({ where: { id: { in: ids } }, data: { status: 'SENT', sentAt: new Date(), lockedAt: null, error: null } });
      await this.limits.increment('mail-day', vnDay(new Date()), DAY_WINDOW_SEC);
      if (user.emailFailCount > 0) await this.prisma.user.update({ where: { id: user.id }, data: { emailFailCount: 0 } });
      return 'sent';
    } catch (err) {
      const kind = smtpFailureKind(err as { responseCode?: number });
      const error = sanitizeErrorMessage(describeError(err)).slice(0, 300);
      if (kind === 'temporary' && first.attempts + 1 < EMAIL_MAX_ATTEMPTS) {
        await this.prisma.emailDelivery.updateMany({
          where: { id: { in: ids } },
          data: { status: 'QUEUED', lockedAt: null, attempts: { increment: 1 }, error, sendAfter: new Date(Date.now() + retryDelayMinutes(first.attempts + 1) * 60_000) },
        });
        return 'retry';
      }
      await this.prisma.emailDelivery.updateMany({ where: { id: { in: ids } }, data: { status: 'FAILED', lockedAt: null, attempts: { increment: 1 }, error } });
      if (kind === 'permanent') await this.countPermanentFailure(user.id, address);
      this.logger.warn(`Email thông báo #${first.id} gửi lỗi (${kind}): ${error}`);
      return 'failed';
    }
  }

  // Hộp thư hỏng (SMTP 5xx): đủ 3 lần thì tạm ngừng gửi tới người đó và báo họ trên web (địa chỉ đã che bớt).
  private async countPermanentFailure(userId: bigint, address: string): Promise<void> {
    const updated = await this.prisma.user.update({ where: { id: userId }, data: { emailFailCount: { increment: 1 } }, select: { emailFailCount: true, emailPausedAt: true } });
    if (updated.emailFailCount < EMAIL_PAUSE_AFTER_FAILURES || updated.emailPausedAt) return;
    await this.prisma.user.update({ where: { id: userId }, data: { emailPausedAt: new Date() } });
    await this.notifications.notify(
      [
        {
          userId,
          title: 'Email nhận thông báo đang tạm ngừng',
          body: `Email ${maskEmail(address)} không nhận được thư, hãy kiểm tra lại địa chỉ trong phần "Nhận thông báo" của trang tài khoản/hồ sơ rồi xác minh lại.`,
        },
      ],
      'web',
    );
  }

  // Tỉ lệ lỗi trong 1 giờ (ít nhất 10 thư) vượt `monitor.mail_fail_rate` → cảnh báo; về bình thường thì đóng.
  private async checkFailRate(now: Date): Promise<void> {
    const since = new Date(now.getTime() - 3600_000);
    const [sent, failed, threshold] = await Promise.all([
      this.prisma.emailDelivery.count({ where: { status: 'SENT', sentAt: { gte: since } } }),
      this.prisma.emailDelivery.count({ where: { status: 'FAILED', updatedAt: { gte: since } } }),
      this.settings.effective('monitor.mail_fail_rate'),
    ]);
    const total = sent + failed;
    const key = 'mail_failing';
    if (total >= FAIL_RATE_MIN_SAMPLES && (failed / total) * 100 > Number(threshold)) {
      await this.alerts.open('mail_failing', key, 'Email thông báo gửi lỗi nhiều', `${failed}/${total} thư lỗi trong 1 giờ qua (ngưỡng ${threshold}%). Kiểm tra cấu hình SMTP và trang Giám sát.`);
    } else if (total >= FAIL_RATE_MIN_SAMPLES) {
      await this.alerts.resolveByKey(key);
    }
  }

  private secret(): string {
    return this.config.get('JWT_ACCESS_SECRET', { infer: true });
  }
}

