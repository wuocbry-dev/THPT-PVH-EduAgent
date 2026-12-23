import { BadRequestException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  categoryAllowed,
  EMAIL_CATEGORIES,
  EMAIL_CATEGORY_KEYS,
  type EmailStatsDto,
  type NotificationPreferencesDto,
} from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { clockText, clockValue } from '../../common/utils/clock.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import type { PreferencesInput } from './dto/email-notify.dto.js';
import { readUnsubscribeToken } from './email-crypto.js';
import { EmailSenderService } from './email-sender.service.js';

const INVALID_UNSUBSCRIBE = 'Link huỷ nhận không hợp lệ. Bạn có thể tắt loại tin trong phần "Nhận thông báo" của cổng.';

// Bước 43 – cài đặt nhận email của từng người (loại tin × email, tuỳ chọn chung), huỷ nhận một chạm, số liệu cho trang Giám sát.
// Bản tin sáng/bản tin tuần dùng cài đặt riêng ở agent_preferences (kênh "email"): ở đây chỉ hiện trạng thái, không lưu trùng.
@Injectable()
export class EmailPreferencesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditLogService,
    private readonly sender: EmailSenderService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async get(user: AuthUser): Promise<NotificationPreferencesDto> {
    const uid = BigInt(user.id);
    const [prefs, agentPrefs, u] = await Promise.all([
      this.prisma.notificationPreference.findMany({ where: { userId: uid } }),
      this.prisma.agentPreference.findMany({ where: { userId: uid } }),
      this.prisma.user.findUniqueOrThrow({ where: { id: uid }, select: { notifyAlsoRegular: true, notifyQuietStart: true, notifyQuietEnd: true } }),
    ]);
    return {
      categories: EMAIL_CATEGORY_KEYS.filter((c) => categoryAllowed(c, user.permissions)).map((category) => {
        const info = EMAIL_CATEGORIES[category];
        const managed = !!info.managedByAgentPreferences;
        const agentKind = category === 'brief' ? 'BRIEF' : 'TASK_DIGEST';
        return {
          category,
          name: info.name,
          optOut: info.optOut,
          managedElsewhere: managed,
          emailEnabled: managed
            ? agentPrefs.some((p) => p.kind === agentKind && p.channel === 'email' && p.enabled !== false)
            : !info.optOut || (prefs.find((p) => p.category === category)?.emailEnabled ?? true),
        };
      }),
      alsoRegular: u.notifyAlsoRegular,
      quietStart: clockText(u.notifyQuietStart),
      quietEnd: clockText(u.notifyQuietEnd),
    };
  }

  async put(user: AuthUser, input: PreferencesInput, ip?: string): Promise<NotificationPreferencesDto> {
    const uid = BigInt(user.id);
    const changes = (input.categories ?? []).filter((c) => {
      const info = EMAIL_CATEGORIES[c.category];
      return info.optOut && !info.managedByAgentPreferences && categoryAllowed(c.category, user.permissions);
    });
    await this.prisma.$transaction([
      ...changes.map((c) =>
        this.prisma.notificationPreference.upsert({
          where: { userId_category: { userId: uid, category: c.category } },
          create: { userId: uid, category: c.category, emailEnabled: c.emailEnabled },
          update: { emailEnabled: c.emailEnabled },
        }),
      ),
      this.prisma.user.update({
        where: { id: uid },
        data: {
          ...(input.alsoRegular === undefined ? {} : { notifyAlsoRegular: input.alsoRegular }),
          ...(input.quietStart === undefined ? {} : { notifyQuietStart: clockValue(input.quietStart), notifyQuietEnd: clockValue(input.quietEnd ?? null) }),
        },
      }),
    ]);
    await this.audit.record({ userId: user.id, channel: 'web', action: 'email.preferences', params: { changed: changes.map((c) => c.category) }, ok: true, ip });
    return this.get(user);
  }

  // Huỷ nhận một chạm (POST – trang /huy-nhan-email bấm nút xác nhận, hoặc ứng dụng thư theo List-Unsubscribe-Post). Mở link
  // GET không bao giờ huỷ. Token mờ, không hết hạn; loại tin bắt buộc theo vai trò thì không huỷ được.
  async unsubscribe(token: string, ip?: string): Promise<{ category: string; name: string }> {
    const { count } = await this.limits.increment('email-unsubscribe-ip', ip ?? 'unknown', 3600);
    if (count > 60) throw new HttpException('Thao tác quá nhiều lần, thử lại sau.', HttpStatus.TOO_MANY_REQUESTS);
    const data = readUnsubscribeToken(this.config.get('JWT_ACCESS_SECRET', { infer: true }), token);
    const info = data ? EMAIL_CATEGORIES[data.category] : null;
    const user = data ? await this.prisma.user.findUnique({ where: { id: BigInt(data.userId) }, select: { id: true } }) : null;
    if (!data || !info || !info.optOut || !user) throw new BadRequestException(INVALID_UNSUBSCRIBE);
    if (info.managedByAgentPreferences) {
      await this.prisma.agentPreference.updateMany({
        where: { userId: user.id, kind: data.category === 'brief' ? 'BRIEF' : 'TASK_DIGEST', channel: 'email' },
        data: { channel: 'auto' },
      });
    } else {
      await this.prisma.notificationPreference.upsert({
        where: { userId_category: { userId: user.id, category: data.category } },
        create: { userId: user.id, category: data.category, emailEnabled: false },
        update: { emailEnabled: false },
      });
    }
    // Thư cùng loại còn chờ thì thôi gửi.
    await this.prisma.emailDelivery.updateMany({
      where: { userId: user.id, category: data.category, status: 'QUEUED' },
      data: { status: 'SKIPPED', error: 'Người nhận đã huỷ nhận loại tin này' },
    });
    await this.audit.record({ userId: data.userId, channel: 'web', action: 'email.unsubscribe', params: { category: data.category }, ok: true, ip });
    return { category: data.category, name: info.name };
  }

  // Trang Giám sát (system:read): chỉ số lượng, không bao giờ có địa chỉ.
  async stats(actor: AuthUser, now = new Date()): Promise<EmailStatsDto> {
    assertPermission(actor, 'system:read');
    const start = new Date(new Date(now.getTime() + 7 * 3600_000).toISOString().slice(0, 10) + 'T00:00:00+07:00');
    const [grouped, deferred, byRole, paused, limits] = await Promise.all([
      this.prisma.emailDelivery.groupBy({ by: ['status'], where: { updatedAt: { gte: start } }, _count: { _all: true } }),
      this.prisma.emailDelivery.count({ where: { status: 'QUEUED', deferred: true } }),
      this.prisma.$queryRaw<{ role: string; verified: number; total: number }[]>`
        SELECT r.code AS role,
               count(DISTINCT u.id) FILTER (WHERE EXISTS (SELECT 1 FROM user_emails e WHERE e.user_id = u.id AND e.verified_at IS NOT NULL))::int AS verified,
               count(DISTINCT u.id)::int AS total
        FROM users u JOIN user_roles ur ON ur.user_id = u.id JOIN roles r ON r.id = ur.role_id
        WHERE u.status = 'ACTIVE'
        GROUP BY 1 ORDER BY 1`,
      this.prisma.user.count({ where: { emails: { some: { pausedAt: { not: null } } } } }),
      this.sender.limitsNow(),
    ]);
    const n = (s: string) => grouped.find((g) => g.status === s)?._count._all ?? 0;
    return {
      today: { sent: n('SENT'), failed: n('FAILED'), queued: n('QUEUED') + n('SENDING'), deferred, skipped: n('SKIPPED') },
      dailyMax: limits.dailyMax,
      verifiedByRole: byRole,
      paused,
    };
  }
}
