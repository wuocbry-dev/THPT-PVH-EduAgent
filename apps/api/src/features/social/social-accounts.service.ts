import { BadGatewayException, BadRequestException, HttpException, HttpStatus, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Inject } from '@nestjs/common';
import type { SocialAccountDto, SocialAccountsDto } from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { sanitizeErrorMessage } from '../../common/utils/sanitize-error.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { verifyPassword } from '../auth/password.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { SOCIAL_CHANNEL, SocialChannelError, type SocialChannelDriver } from './channels/social-channel.js';
import { connectFacebookSchema, disconnectSchema } from './dto/social.dto.js';
import { decryptToken, encryptToken, parseTokenKey } from './social-crypto.js';

const CONNECTS_PER_HOUR = 10;
export const SOCIAL_TOKEN_ALERT_KEY = 'social-token-FACEBOOK';

// Bước 54 – Quản trị (setting:manage) kết nối/ngắt kết nối Fanpage bằng Page ID + mã của người dùng hệ thống (Meta Business),
// luôn nhập lại mật khẩu. Mã của trang chỉ lưu MÃ HOÁ (SOCIAL_TOKEN_KEY); không bao giờ trả ra API, log, audit, thông báo.
// Kiểm hằng ngày (job social-check 05:30): mã hỏng → NEEDS_RECONNECT + cảnh báo social_token + báo người đã hẹn bài 7 ngày tới.
@Injectable()
export class SocialAccountsService {
  private readonly logger = new Logger(SocialAccountsService.name);
  private readonly key: Buffer | null;
  // Cảnh báo social_token do SocialRuntimeModule đăng ký (module lõi không phụ thuộc trung tâm giám sát → tránh vòng phụ thuộc).
  private readonly brokenListeners: ((pageName: string, reason: string) => Promise<unknown>)[] = [];
  private readonly restoredListeners: ((pageName: string | null) => Promise<unknown>)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly limits: RateLimitService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    @Inject(SOCIAL_CHANNEL) private readonly channel: SocialChannelDriver,
    config: ConfigService<Env, true>,
  ) {
    const raw = config.get('SOCIAL_TOKEN_KEY', { infer: true });
    this.key = raw ? parseTokenKey(raw) : null;
  }

  onTokenBroken(listener: (pageName: string, reason: string) => Promise<unknown>): void {
    this.brokenListeners.push(listener);
  }

  onTokenRestored(listener: (pageName: string | null) => Promise<unknown>): void {
    this.restoredListeners.push(listener);
  }

  private emit<T extends unknown[]>(listeners: ((...args: T) => Promise<unknown>)[], ...args: T): Promise<unknown> {
    return Promise.all(listeners.map((l) => l(...args).catch((err) => this.logger.error(`Không xử lý được sự kiện Fanpage: ${describeError(err)}`))));
  }

  get keyConfigured(): boolean {
    return this.key !== null;
  }

  async list(actor: AuthUser): Promise<SocialAccountsDto> {
    if (!can(actor, 'system:read') && !can(actor, 'social:publish')) assertPermission(actor, 'social:publish');
    const rows = await this.prisma.socialAccount.findMany({ orderBy: { channel: 'asc' } });
    return {
      accounts: rows.map((r) => this.toDto(r)),
      keyConfigured: this.keyConfigured,
      canManage: can(actor, 'setting:manage'),
      zaloManual: (await this.settings.effective('social.zalo_manual')) !== 'false',
    };
  }

  // Quyền trước, rồi mới đọc body (bảng ROUTES/role-matrix: người thiếu quyền luôn nhận 403).
  async connectFacebook(actor: AuthUser, body: unknown, ip?: string): Promise<SocialAccountDto> {
    assertPermission(actor, 'setting:manage');
    const input = parseOr400(connectFacebookSchema, body);
    const key = this.requireKey();
    const { count, retryAfterSec } = await this.limits.increment('social-connect', actor.id, 3600);
    if (count > CONNECTS_PER_HOUR) throw new HttpException(`Bạn kết nối quá nhiều lần, thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    await this.confirmPassword(actor, input.confirmPassword);
    let page;
    try {
      page = await this.channel.verify(input.pageId, input.token);
    } catch (err) {
      await this.record(actor, 'social.account_connect', ip, { channel: 'FACEBOOK', ok: false }, false);
      if (err instanceof SocialChannelError && err.kind === 'retry') throw new BadGatewayException('Không kết nối được Facebook lúc này, hãy thử lại');
      throw new BadRequestException('Mã không hợp lệ hoặc chưa được giao Fanpage này');
    }
    const data = {
      externalId: page.pageId,
      name: page.name.slice(0, 200),
      tokenEnc: Uint8Array.from(encryptToken(page.pageToken, key)),
      status: 'ACTIVE' as const,
      connectedBy: BigInt(actor.id),
      connectedAt: new Date(),
      checkedAt: new Date(),
      lastError: null,
    };
    const row = await this.prisma.socialAccount.upsert({ where: { channel: 'FACEBOOK' }, create: { channel: 'FACEBOOK', ...data }, update: data });
    await this.emit(this.restoredListeners, row.name);
    await this.record(actor, 'social.account_connect', ip, { channel: 'FACEBOOK', name: row.name });
    return this.toDto(row);
  }

  async disconnectFacebook(actor: AuthUser, body: unknown, ip?: string): Promise<void> {
    assertPermission(actor, 'setting:manage');
    const input = parseOr400(disconnectSchema, body);
    await this.confirmPassword(actor, input.confirmPassword);
    const row = await this.prisma.socialAccount.findUnique({ where: { channel: 'FACEBOOK' } });
    if (!row) return;
    await this.prisma.socialAccount.delete({ where: { id: row.id } });
    await this.emit(this.restoredListeners, null);
    await this.record(actor, 'social.account_disconnect', ip, { channel: 'FACEBOOK', name: row.name });
  }

  async checkNow(actor: AuthUser, ip?: string): Promise<SocialAccountDto> {
    assertPermission(actor, 'setting:manage');
    const row = await this.prisma.socialAccount.findUnique({ where: { channel: 'FACEBOOK' } });
    if (!row) throw new BadRequestException('Chưa kết nối Fanpage');
    const result = await this.checkOne(row);
    await this.record(actor, 'social.account_check', ip, { channel: 'FACEBOOK', name: row.name, status: result.status });
    return result;
  }

  // Job social-check hằng ngày (không có người thao tác): chỉ kiểm, ghi trạng thái, mở/đóng cảnh báo.
  async checkAll(): Promise<{ checked: number }> {
    const rows = await this.prisma.socialAccount.findMany({ where: { channel: 'FACEBOOK' } });
    for (const row of rows) await this.checkOne(row);
    if (rows.length) await this.audit.record({ userId: null, channel: 'scheduler', action: 'social.account_check', params: { channel: 'FACEBOOK', checked: rows.length }, ok: true });
    return { checked: rows.length };
  }

  // Mã của trang (giải mã) cho hàng đợi đăng bài; tài khoản không hoạt động → null.
  async activeFacebook(): Promise<{ pageId: string; name: string; token: string } | null> {
    const row = await this.prisma.socialAccount.findUnique({ where: { channel: 'FACEBOOK' } });
    if (!row || row.status !== 'ACTIVE' || !this.key) return null;
    return { pageId: row.externalId, name: row.name, token: decryptToken(row.tokenEnc, this.key) };
  }

  // Mã hỏng phát hiện lúc đăng bài (hàng đợi gọi) hoặc lúc kiểm.
  async markNeedsReconnect(reason: string): Promise<void> {
    const row = await this.prisma.socialAccount.findUnique({ where: { channel: 'FACEBOOK' } });
    if (!row) return;
    const lastError = sanitizeErrorMessage(reason).slice(0, 500);
    await this.prisma.socialAccount.update({ where: { id: row.id }, data: { status: 'NEEDS_RECONNECT', lastError, checkedAt: new Date() } });
    if (row.status === 'NEEDS_RECONNECT') return;
    await this.emit(this.brokenListeners, row.name, lastError);
    await this.notifyUpcoming(row.name);
  }

  private async checkOne(row: { id: bigint; externalId: string; name: string; tokenEnc: Uint8Array; status: string }): Promise<SocialAccountDto> {
    if (!this.key) {
      await this.markNeedsReconnect('Chưa cấu hình khoá mã hoá SOCIAL_TOKEN_KEY trên máy chủ');
    } else {
      try {
        const page = await this.channel.check(row.externalId, decryptToken(row.tokenEnc, this.key));
        await this.prisma.socialAccount.update({ where: { id: row.id }, data: { status: 'ACTIVE', name: page.name.slice(0, 200), checkedAt: new Date(), lastError: null } });
        if (row.status !== 'ACTIVE') await this.emit(this.restoredListeners, page.name);
      } catch (err) {
        if (err instanceof SocialChannelError && err.kind === 'auth') await this.markNeedsReconnect(err.message);
        else if (err instanceof Error && err.message.startsWith('Không giải mã')) await this.markNeedsReconnect(err.message);
        else {
          // Lỗi mạng tạm thời: chỉ ghi lần kiểm, không đổi trạng thái.
          await this.prisma.socialAccount.update({ where: { id: row.id }, data: { checkedAt: new Date(), lastError: sanitizeErrorMessage(err instanceof Error ? err.message : String(err)).slice(0, 500) } });
        }
      }
    }
    return this.toDto(await this.prisma.socialAccount.findUniqueOrThrow({ where: { id: row.id } }));
  }

  // Báo người đã hẹn bài lên Facebook trong 7 ngày tới (kênh web) rằng bài sẽ không đăng được tới khi kết nối lại.
  private async notifyUpcoming(pageName: string): Promise<void> {
    const until = new Date(Date.now() + 7 * 86_400_000);
    const rows = await this.prisma.socialPost.findMany({
      where: { status: 'SCHEDULED', publishAt: { lte: until }, scheduledBy: { not: null }, targets: { some: { channel: 'FACEBOOK', status: 'SCHEDULED' } } },
      select: { scheduledBy: true },
      distinct: ['scheduledBy'],
    });
    if (rows.length === 0) return;
    await this.notifications.notify(
      rows.map((r) => ({
        userId: r.scheduledBy!.toString(),
        title: `Fanpage ${pageName} cần kết nối lại`,
        body: 'Bài đã hẹn đăng lên Facebook sẽ không đăng được cho tới khi Quản trị kết nối lại Fanpage.',
      })),
      'web',
    );
  }

  private requireKey(): Buffer {
    if (!this.key) throw new ServiceUnavailableException('Chưa cấu hình khoá mã hoá (SOCIAL_TOKEN_KEY) trên máy chủ nên chưa kết nối được Fanpage');
    return this.key;
  }

  private async confirmPassword(actor: AuthUser, password: string): Promise<void> {
    const { count } = await this.limits.peek('social-password', actor.id);
    if (count >= 5) throw new HttpException('Nhập sai mật khẩu quá nhiều lần, thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(actor.id) }, select: { passwordHash: true } });
    if (!(await verifyPassword(password, me.passwordHash))) {
      await this.limits.increment('social-password', actor.id, 900);
      throw new BadRequestException('Mật khẩu xác nhận không đúng');
    }
    await this.limits.reset('social-password', actor.id);
  }

  private toDto(r: { channel: 'FACEBOOK' | 'ZALO'; name: string; status: 'ACTIVE' | 'NEEDS_RECONNECT'; connectedAt: Date; checkedAt: Date | null; lastError: string | null }): SocialAccountDto {
    return { channel: r.channel, name: r.name, status: r.status, connectedAt: r.connectedAt.toISOString(), checkedAt: r.checkedAt?.toISOString() ?? null, lastError: r.lastError };
  }

  // Audit chỉ kênh, tên trang, kết quả – không bao giờ mã truy cập.
  private record(actor: AuthUser, action: string, ip: string | undefined, params: Record<string, unknown>, ok = true) {
    return this.audit.record({ userId: actor.id, channel: 'web', action, targetType: 'social_account', params, ok, ip });
  }
}

export function parseOr400<T>(schema: { safeParse: (v: unknown) => { success: true; data: T } | { success: false; error: { issues: { message: string }[] } } }, body: unknown): T {
  const parsed = schema.safeParse(body ?? {});
  if (!parsed.success) throw new BadRequestException(parsed.error.issues.map((i) => i.message).join('; '));
  return parsed.data;
}
