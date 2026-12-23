import { Injectable, Logger } from '@nestjs/common';
import {
  categoryAllowed,
  EMAIL_CATEGORIES,
  excerpt,
  IMPORTANT_EMAIL_TTL_HOURS,
  notifyAddress,
  pickChannels,
  portalLinkFor,
  quietHoursSendAt,
  type EmailCategory,
  type Role,
} from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { clockText } from '../../common/utils/clock.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { JOB_MAIL_SEND, MAIL_QUEUE } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { USER_EMAILS, emailFields } from '../users/user-emails.js';

export interface EmailItem {
  userId: bigint | string;
  category: EmailCategory;
  important?: boolean;
  // Nguồn + mốc: duy nhất theo (người nhận, loại, nguồn, mốc) → gửi lại cùng tin không tạo thư thứ hai.
  ref: { type: string; id: bigint | string };
  mark?: string;
  title: string;
  // HTML hoặc chữ thường; chỉ lưu và gửi phần trích ≤ 200 ký tự.
  body: string;
  // Trang trên cổng ("/…"); bỏ trống = trang theo loại tin trong cổng chính của người nhận.
  linkPath?: string | null;
  expiresAt?: Date | null;
  // Giờ yên lặng không được dời thư quá lúc này (nhắc sự kiện: giờ bắt đầu − 2 giờ).
  latest?: Date | null;
  // Bản tin sáng/tuần: người dùng đã chọn kênh email ở cài đặt riêng → không xét liên kết Telegram và notification_preferences.
  chosenEmail?: boolean;
}

const USER_FIELDS = {
  id: true,
  status: true,
  emails: USER_EMAILS,
  telegramChatId: true,
  notifyAlsoRegular: true,
  notifyQuietStart: true,
  notifyQuietEnd: true,
  roles: { select: { role: { select: { code: true, permissions: { select: { permission: { select: { code: true } } } } } } } },
} as const;

// Bước 43 – tạo hàng đợi email thông báo (bảng email_deliveries) theo luật pickChannels. Không gửi gì ở đây: hàng đợi `mail`
// gửi dần (EmailSenderService). Kiểm lại lúc tạo: công tắc `mail.notify_enabled`, tài khoản ACTIVE, còn quyền nhận loại tin,
// chưa tắt loại tin, có địa chỉ ĐÃ XÁC MINH. Không bao giờ ghi địa chỉ email vào log.
@Injectable()
export class EmailDispatchService {
  private readonly logger = new Logger(EmailDispatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly queue: QueueService,
  ) {}

  async enabled(): Promise<boolean> {
    return (await this.settings.effective('mail.notify_enabled')) === 'true';
  }

  // Trả số thư đã xếp hàng (không tính thư trùng đã có).
  async queueEmails(items: EmailItem[], now = new Date()): Promise<number> {
    if (items.length === 0 || !(await this.enabled())) return 0;
    try {
      const ids = [...new Set(items.map((i) => BigInt(i.userId)))];
      const [users, prefs, quietStart, quietEnd] = await Promise.all([
        this.prisma.user.findMany({ where: { id: { in: ids }, status: 'ACTIVE' }, select: USER_FIELDS }),
        this.prisma.notificationPreference.findMany({ where: { userId: { in: ids } } }),
        this.settings.effective('notify.quiet_start'),
        this.settings.effective('notify.quiet_end'),
      ]);
      const byId = new Map(users.map((u) => [u.id, u]));
      const rows = [];
      for (const item of items) {
        const u = byId.get(BigInt(item.userId));
        if (!u) continue;
        const roles = u.roles.map((r) => r.role.code as Role);
        const permissions = u.roles.flatMap((r) => r.role.permissions.map((p) => p.permission.code));
        if (!categoryAllowed(item.category, permissions)) continue;
        const info = EMAIL_CATEGORIES[item.category];
        const pref = prefs.find((p) => p.userId === u.id && p.category === item.category);
        const address = notifyAddress(emailFields(u));
        const important = !!item.important;
        const email = item.chosenEmail
          ? !!address
          : pickChannels({
              category: item.category,
              important,
              telegramLinked: !!u.telegramChatId,
              address,
              emailEnabled: info.optOut ? (pref?.emailEnabled ?? true) : true,
              alsoRegular: u.notifyAlsoRegular,
            }).email;
        if (!email) continue;
        const own = { start: clockText(u.notifyQuietStart), end: clockText(u.notifyQuietEnd) };
        const quiet = own.start && own.end ? { start: own.start, end: own.end } : { start: quietStart, end: quietEnd };
        const sendAfter = quietHoursSendAt(now, quiet, item.latest ?? null);
        rows.push({
          userId: u.id,
          category: item.category,
          refType: item.ref.type,
          refId: BigInt(item.ref.id),
          mark: item.mark ?? '',
          title: item.title.replace(/\s+/g, ' ').trim().slice(0, 200),
          excerpt: excerpt(item.body),
          linkPath: item.linkPath ?? portalLinkFor(roles, item.category),
          important,
          sendAfter,
          deferred: sendAfter.getTime() > now.getTime(),
          expiresAt: item.expiresAt ?? (important ? new Date(now.getTime() + IMPORTANT_EMAIL_TTL_HOURS * 3600_000) : null),
        });
      }
      if (rows.length === 0) return 0;
      const { count } = await this.prisma.emailDelivery.createMany({ data: rows, skipDuplicates: true });
      if (count > 0) await this.queue.enqueue(MAIL_QUEUE, JOB_MAIL_SEND, {}, `mail-send-${Date.now()}`);
      return count;
    } catch (err) {
      // Email chỉ là kênh phụ: lỗi xếp hàng không làm hỏng thao tác chính (thông báo trên web vẫn có).
      this.logger.error(`Không xếp được email thông báo: ${describeError(err)}`);
      return 0;
    }
  }
}
