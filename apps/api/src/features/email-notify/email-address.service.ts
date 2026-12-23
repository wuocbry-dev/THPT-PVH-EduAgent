import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  type OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { notifyAddress, studentResetReadyAt, VERIFY_LINKS_PER_DAY, VERIFY_TOKEN_HOURS, type NotifyEmailDto } from '@pvh/shared';
import { assertPermission, isStudentOnly } from '../../common/guards/permission.js';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { MailService } from '../../infrastructure/mail/mail.service.js';
import { JOB_MAIL_ADDRESS, MAIL_QUEUE } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { addressHash, maskEmail, newOpaqueToken, tokenHash } from './email-crypto.js';
import { EmailSenderService } from './email-sender.service.js';
import { renderAddressChangedNotice, renderLoginEmailNotice, renderVerifyEmail } from './email-template.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { verifyPassword } from '../auth/password.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { USER_EMAILS, emailFields, usedToLogin, withEmails } from '../users/user-emails.js';

type Purpose = 'VERIFY_LOGIN' | 'VERIFY_NOTIFY';
const INVALID_LINK = 'Link xác minh không hợp lệ hoặc đã hết hạn. Hãy gửi lại link trong phần "Nhận thông báo".';
const DAY_SEC = 24 * 3600;
const BULK_MAX = 2000;

// Bước 43 – địa chỉ nhận thông báo và xác minh email.
// - Email đăng nhập (`user_emails` loại LOGIN) giữ nguyên vai trò. Email loại NOTIFY để nhận thông báo và thư mật khẩu (học sinh: link
//   quên mật khẩu chỉ sau STUDENT_RESET_WAIT_HOURS kể từ lúc xác minh); với nhân sự, khi chủ tài khoản (nhập lại mật khẩu)
//   hoặc quản trị bật `login_enabled`, còn dùng được để đăng nhập song song với tài khoản cấp sẵn.
// - Đặt/đổi/xoá email nhận thông báo phải nhập lại mật khẩu hiện tại; địa chỉ cũ đã xác minh nhận thư báo, chủ tài khoản nhận
//   thông báo trên cổng.
// - Link xác minh một lần, hạn 24 giờ, token mờ (CSDL chỉ lưu hash); đổi địa chỉ thì link cũ hết dùng được; tối đa 5 link/ngày/
//   người; mọi lỗi trả CÙNG một thông báo.
// - Audit và log không bao giờ ghi địa chỉ email: chỉ "đã đặt/đã xác minh/đã xoá email nhận thông báo".
@Injectable()
export class EmailAddressService implements OnModuleInit {
  private readonly logger = new Logger(EmailAddressService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditLogService,
    private readonly queue: QueueService,
    private readonly sender: EmailSenderService,
    private readonly config: ConfigService<Env, true>,
    private readonly notifications: NotificationsService,
  ) {}

  onModuleInit(): void {
    // Thư xác minh hàng loạt (ADMIN) gửi qua hàng đợi `mail`.
    this.sender.onAddressJob(async (data) => {
      await this.sendLink(BigInt(String(data.userId)), 'VERIFY_LOGIN', { bulk: true }).catch((err) =>
        this.logger.warn(`Không gửi được thư xác minh hàng loạt: ${describeError(err)}`),
      );
    });
  }

  async status(user: AuthUser): Promise<NotifyEmailDto> {
    const u = withEmails(await this.prisma.user.findUniqueOrThrow({
      where: { id: BigInt(user.id) },
      select: { emails: USER_EMAILS, telegramChatId: true },
    }));
    const student = isStudentOnly(user);
    const current = notifyAddress(u);
    const pending = (u.notifyEmail && !u.notifyEmailVerifiedAt) || (u.email && !u.emailVerifiedAt && !u.notifyEmail);
    // Học sinh: email nhận thông báo đã xác minh chỉ nhận link quên mật khẩu sau thời gian chờ.
    const readyAt = student && u.notifyEmail ? studentResetReadyAt(u.notifyEmailVerifiedAt) : null;
    const waiting = !!readyAt && readyAt.getTime() > Date.now();
    return {
      current: current ? maskEmail(current) : null,
      source: current ? (u.notifyEmail && u.notifyEmailVerifiedAt ? 'notify' : 'login') : null,
      state: u.emailPausedAt ? 'paused' : current ? 'verified' : pending ? 'pending' : 'none',
      notifyEmail: u.notifyEmail,
      notifyEmailVerified: !!u.notifyEmailVerifiedAt,
      loginEmail: u.email,
      loginEmailVerified: !!u.emailVerifiedAt,
      canUseLoginEmail: !!u.email,
      telegramLinked: !!u.telegramChatId,
      notifyLogin: u.notifyLogin,
      canUseNotifyForLogin: !student && !!u.notifyEmail && !!u.notifyEmailVerifiedAt,
      resetUsable: !!u.notifyEmail && !!u.notifyEmailVerifiedAt && !waiting,
      resetReadyAt: waiting && readyAt ? readyAt.toISOString() : null,
    };
  }

  // Đặt/đổi email nhận thông báo (phải nhập lại mật khẩu hiện tại): mất xác minh cũ, bỏ tạm ngừng, gửi link xác minh mới,
  // báo tới địa chỉ CŨ đã xác minh và vào hộp thông báo trên cổng.
  async setNotifyEmail(user: AuthUser, email: string, password: string, ip?: string): Promise<NotifyEmailDto> {
    await this.confirmPassword(user, password);
    const address = email.trim().toLowerCase();
    const u = withEmails(await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(user.id) }, select: { fullName: true, emails: USER_EMAILS } }));
    if (u.notifyEmail === address && u.notifyEmailVerifiedAt) return this.status(user);
    const userId = BigInt(user.id);
    await this.prisma.$transaction([
      this.prisma.userEmail.upsert({
        where: { userId_purpose: { userId, purpose: 'NOTIFY' } },
        create: { userId, purpose: 'NOTIFY', address },
        // Đổi địa chỉ: địa chỉ mới chưa xác minh nên thôi dùng để đăng nhập (bật lại sau khi xác minh).
        update: { address, verifiedAt: null, loginEnabled: false },
      }),
      this.prisma.userEmail.updateMany({ where: { userId }, data: { pausedAt: null, failCount: 0 } }),
    ]);
    await this.record(user, 'email.notify_set', ip);
    if (u.notifyEmail !== address) await this.warnAddressChanged(user, u.fullName, u.notifyEmailVerifiedAt ? u.notifyEmail : null, address);
    await this.sendLink(BigInt(user.id), 'VERIFY_NOTIFY');
    return this.status(user);
  }

  async removeNotifyEmail(user: AuthUser, password: string, ip?: string): Promise<NotifyEmailDto> {
    await this.confirmPassword(user, password);
    const u = withEmails(await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(user.id) }, select: { fullName: true, emails: USER_EMAILS } }));
    await this.prisma.$transaction([
      this.prisma.userEmail.deleteMany({ where: { userId: BigInt(user.id), purpose: 'NOTIFY' } }),
      this.prisma.userEmail.updateMany({ where: { userId: BigInt(user.id) }, data: { pausedAt: null, failCount: 0 } }),
    ]);
    if (u.notifyEmail) {
      await this.prisma.userToken.updateMany({
        where: { userId: BigInt(user.id), purpose: 'EMAIL_VERIFY', addressHash: addressHash(this.secret(), u.notifyEmail), usedAt: null },
        data: { usedAt: new Date() },
      });
    }
    await this.record(user, 'email.notify_remove', ip);
    if (u.notifyEmail) await this.warnAddressChanged(user, u.fullName, u.notifyEmailVerifiedAt ? u.notifyEmail : null, null);
    return this.status(user);
  }

  // Thư báo (không link) tới địa chỉ cũ đã xác minh + thông báo trên cổng (kênh web). Lỗi gửi thư chỉ ghi log.
  private async warnAddressChanged(user: AuthUser, fullName: string, oldVerified: string | null, next: string | null): Promise<void> {
    const student = isStudentOnly(user);
    const masked = next ? maskEmail(next) : null;
    const advice = student ? 'Nếu không phải em làm, báo ngay giáo viên chủ nhiệm.' : 'Nếu không phải bạn làm, đổi mật khẩu ngay và báo quản trị hệ thống.';
    await this.notifications.notify(
      [{ userId: user.id, title: next ? 'Email nhận thông báo vừa được đổi' : 'Email nhận thông báo vừa bị xoá', body: `${next ? `Địa chỉ mới: ${masked} (chờ xác minh).` : 'Tài khoản không còn email nhận thông báo.'} ${advice}` }],
      'web',
    );
    if (!oldVerified) return;
    await this.mail
      .send({ to: oldVerified, ...renderAddressChangedNotice(fullName, masked, student) })
      .catch((err) => this.logger.warn(`Không gửi được thư báo đổi email nhận thông báo: ${describeError(err)}`));
  }

  // Nhập lại mật khẩu hiện tại (đổi/xoá email, bật đăng nhập bằng email): sai 5 lần trong 15 phút thì tạm chặn.
  private async confirmPassword(user: AuthUser, password: string): Promise<void> {
    const { count } = await this.limits.peek('email-password', user.id);
    if (count >= 5) throw new HttpException('Nhập sai mật khẩu quá nhiều lần, thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(user.id) }, select: { passwordHash: true } });
    if (!(await verifyPassword(password, me.passwordHash))) {
      await this.limits.increment('email-password', user.id, 900);
      throw new BadRequestException('Mật khẩu xác nhận không đúng');
    }
    await this.limits.reset('email-password', user.id);
  }

  // Chủ tài khoản (nhân sự) bật/tắt dùng email cá nhân đã xác minh để đăng nhập: phải nhập lại mật khẩu.
  async setLoginUse(user: AuthUser, enabled: boolean, password: string, ip?: string): Promise<NotifyEmailDto> {
    if (isStudentOnly(user)) throw new ForbiddenException('Học sinh đăng nhập bằng mã học sinh');
    await this.confirmPassword(user, password);
    await this.applyLoginUse(BigInt(user.id), enabled, user, ip);
    return this.status(user);
  }

  // Quản trị (`user:manage`) bật/tắt hộ cho tài khoản nhân sự (vd. khi bàn giao). Kiểm quyền trước khi đọc tài khoản.
  async setLoginUseFor(actor: AuthUser, id: string, enabled: boolean, ip?: string): Promise<{ personalEmailLogin: boolean }> {
    assertPermission(actor, 'user:manage');
    const target = /^\d{1,18}$/.test(id)
      ? await this.prisma.user.findUnique({ where: { id: BigInt(id) }, select: { id: true, roles: { select: { role: { select: { code: true } } } } } })
      : null;
    if (!target) throw new NotFoundException('Không tìm thấy người dùng');
    if (!target.roles.some((r) => r.role.code !== 'STUDENT')) throw new BadRequestException('Học sinh đăng nhập bằng mã học sinh');
    await this.applyLoginUse(target.id, enabled, actor, ip);
    return { personalEmailLogin: enabled };
  }

  private async applyLoginUse(userId: bigint, enabled: boolean, actor: AuthUser, ip?: string): Promise<void> {
    const u = withEmails(await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: { fullName: true, emails: USER_EMAILS },
    }));
    if (u.notifyLogin === enabled) return;
    if (enabled) {
      if (!u.notifyEmail || !u.notifyEmailVerifiedAt) throw new BadRequestException('Email cá nhân chưa được xác minh, hãy xác minh trước');
      const taken = await this.prisma.user.findFirst({ where: { emails: usedToLogin(u.notifyEmail), id: { not: userId } }, select: { id: true } });
      if (taken) throw new ConflictException('Email này đang dùng để đăng nhập một tài khoản khác, không bật được');
    }
    try {
      await this.prisma.userEmail.updateMany({ where: { userId, purpose: 'NOTIFY' }, data: { loginEnabled: enabled } });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Email này đang dùng để đăng nhập một tài khoản khác, không bật được');
      throw err;
    }
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: enabled ? 'email.login_enable' : 'email.login_disable',
      targetType: 'user',
      targetId: userId.toString(),
      params: actor.id === userId.toString() ? {} : { byAdmin: true },
      ok: true,
      ip,
    });
    // Thư bảo mật tới cả hai địa chỉ (không link), để chủ hộp thư biết ngay.
    const addresses = [...new Set([u.email, u.notifyEmail].filter((a): a is string => !!a))];
    const content = renderLoginEmailNotice(u.fullName, maskEmail(u.notifyEmail!), enabled, actor.id !== userId.toString());
    for (const to of addresses) {
      await this.mail.send({ to, ...content }).catch((err) => this.logger.warn(`Không gửi được thư báo email đăng nhập: ${describeError(err)}`));
    }
  }

  // Gửi lại link cho địa chỉ đang chờ xác minh (email nhận thông báo, hoặc email đăng nhập do trường cấp).
  async resend(user: AuthUser): Promise<NotifyEmailDto> {
    const u = withEmails(await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(user.id) }, select: { emails: USER_EMAILS } }));
    if (u.notifyEmail && !u.notifyEmailVerifiedAt) await this.sendLink(BigInt(user.id), 'VERIFY_NOTIFY');
    else if (u.email && !u.emailVerifiedAt) await this.sendLink(BigInt(user.id), 'VERIFY_LOGIN');
    else throw new BadRequestException('Không có địa chỉ nào đang chờ xác minh');
    return this.status(user);
  }

  // Xác minh email đăng nhập do trường cấp (nhân sự, hoặc học sinh được nhập kèm email) để nhận thông báo. Không đổi gì ở
  // đăng nhập/quên mật khẩu (email đăng nhập vốn đã nhận link quên mật khẩu).
  async verifyLogin(user: AuthUser): Promise<NotifyEmailDto> {
    const u = withEmails(await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(user.id) }, select: { emails: USER_EMAILS } }));
    if (!u.email) throw new BadRequestException('Tài khoản chưa có email đăng nhập');
    if (u.emailVerifiedAt) return this.status(user);
    await this.sendLink(BigInt(user.id), 'VERIFY_LOGIN');
    return this.status(user);
  }

  // Link một lần (token mờ, hạn 24 giờ). Tối đa 5 link/ngày/người (cả thư hàng loạt của ADMIN).
  private async sendLink(userId: bigint, purpose: Purpose, opts: { bulk?: boolean } = {}): Promise<void> {
    const row = await this.prisma.user.findUnique({ where: { id: userId }, select: { fullName: true, status: true, emails: USER_EMAILS } });
    const u = row && withEmails(row);
    const address = purpose === 'VERIFY_LOGIN' ? u?.email : u?.notifyEmail;
    if (!u || u.status !== 'ACTIVE' || !address) return;
    const { count } = await this.limits.increment('email-verify-link', userId.toString(), DAY_SEC);
    if (count > VERIFY_LINKS_PER_DAY) {
      if (opts.bulk) return;
      throw new HttpException(`Mỗi ngày chỉ gửi được ${VERIFY_LINKS_PER_DAY} link xác minh. Thử lại vào ngày mai.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const token = newOpaqueToken();
    await this.prisma.userToken.create({
      data: {
        userId,
        purpose: 'EMAIL_VERIFY',
        tokenHash: tokenHash(token),
        addressHash: addressHash(this.secret(), address),
        expiresAt: new Date(Date.now() + VERIFY_TOKEN_HOURS * 3600_000),
      },
    });
    const origin = this.config.get('WEB_ORIGIN', { infer: true }).replace(/\/+$/, '');
    await this.mail.send({ to: address, ...renderVerifyEmail(u.fullName, `${origin}/xac-minh-email?token=${token}`, purpose === 'VERIFY_LOGIN') });
  }

  // Trang công khai /xac-minh-email gọi. Mọi lỗi (sai, hết hạn, đã dùng, địa chỉ đã đổi, tài khoản khoá) cùng một câu.
  async verify(token: string, ip?: string): Promise<{ ok: true }> {
    const { count } = await this.limits.increment('email-verify-ip', ip ?? 'unknown', 3600);
    if (count > 30) throw new HttpException('Thao tác quá nhiều lần, thử lại sau.', HttpStatus.TOO_MANY_REQUESTS);
    const row = await this.prisma.userToken.findUnique({
      where: { tokenHash: tokenHash(token), purpose: 'EMAIL_VERIFY' },
      include: { user: { select: { id: true, status: true, emails: USER_EMAILS } } },
    });
    // Link chứng minh quyền dùng ĐỊA CHỈ: khớp địa chỉ nào hiện có thì xác minh địa chỉ đó (cả hai nếu trùng nhau).
    const proves = (address: string | null | undefined) => !!row?.addressHash && !!address && addressHash(this.secret(), address) === row.addressHash;
    const owned = row ? emailFields(row.user) : null;
    const login = proves(owned?.email);
    const notify = proves(owned?.notifyEmail);
    if (
      !row ||
      row.usedAt ||
      row.expiresAt.getTime() <= Date.now() ||
      row.user.status !== 'ACTIVE' ||
      (!login && !notify)
    ) {
      throw new BadRequestException(INVALID_LINK);
    }
    const { count: used } = await this.prisma.userToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: new Date() } });
    if (used !== 1) throw new BadRequestException(INVALID_LINK);
    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.userEmail.updateMany({ where: { userId: row.userId, purpose: { in: [...(login ? (['LOGIN'] as const) : []), ...(notify ? (['NOTIFY'] as const) : [])] } }, data: { verifiedAt: now } }),
      this.prisma.userEmail.updateMany({ where: { userId: row.userId }, data: { pausedAt: null, failCount: 0 } }),
    ]);
    await this.audit.record({
      userId: row.userId.toString(),
      channel: 'web',
      action: 'email.verified',
      params: { purpose: notify ? 'notify' : 'login' },
      ok: true,
      ip,
    });
    return { ok: true };
  }

  // ADMIN: gửi link xác minh email đăng nhập cho mọi tài khoản ACTIVE chưa xác minh – qua hàng đợi, giãn theo trần mỗi phút.
  async sendBulkVerification(actor: AuthUser, ip?: string): Promise<{ queued: number }> {
    assertPermission(actor, 'user:manage');
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', emails: { some: { purpose: 'LOGIN', verifiedAt: null } } },
      select: { id: true },
      orderBy: { id: 'asc' },
      take: BULK_MAX,
    });
    const { perMinute } = await this.sender.limitsNow();
    const spacing = Math.ceil(60_000 / perMinute);
    let queued = 0;
    for (const [i, u] of users.entries()) {
      const ok = await this.queue.enqueue(MAIL_QUEUE, JOB_MAIL_ADDRESS, { userId: u.id.toString() }, `verify-${u.id}-${Date.now()}`, i * spacing);
      if (!ok) await this.sendLink(u.id, 'VERIFY_LOGIN', { bulk: true });
      queued++;
    }
    await this.audit.record({ userId: actor.id, channel: 'web', action: 'email.verify_bulk', params: { count: queued }, ok: true, ip });
    return { queued };
  }

  private record(user: AuthUser, action: string, ip?: string) {
    return this.audit.record({ userId: user.id, channel: 'web', action, ok: true, ip });
  }

  private secret(): string {
    return this.config.get('JWT_ACCESS_SECRET', { infer: true });
  }
}
