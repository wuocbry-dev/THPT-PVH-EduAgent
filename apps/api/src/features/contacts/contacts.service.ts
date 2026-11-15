import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  CONTACT_MAX_LINKS,
  CONTACT_MIN_FILL_SEC,
  CONTACT_TOKEN_TTL_SEC,
  CONTACTS_PER_HOUR,
  type ContactDto,
  type ContactFormTokenDto,
  type ContactReplyDto,
  type ContactStatus,
} from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { sanitizeErrorMessage } from '../../common/utils/sanitize-error.js';
import { stripHtml } from '../../common/utils/sanitize-content.js';
import type { Env } from '../../config/env.validation.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { MailService } from '../../infrastructure/mail/mail.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { checkFormToken, countLinks, signFormToken } from './contact-rules.js';
import type { ContactReplyInput, CreateContactInput, ListContactsQuery } from './dto/contacts.dto.js';
import { contactReplyEmail } from './contact-reply-message.js';

const HOUR_SEC = 3600;

const WITH_REPLIES = {
  replies: { include: { author: { select: { fullName: true } } }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.ContactInclude;
type ContactRow = Prisma.ContactGetPayload<{ include: typeof WITH_REPLIES }>;

export interface ContactList {
  items: ContactDto[];
  total: number;
  page: number;
  pageSize: number;
}

// F07 – liên hệ. Gửi: công khai. Xem/trả lời/đổi trạng thái: cần post:approve (biên tập, BGH).
// Bước 37 – chống spam không dùng dịch vụ bên thứ ba: ô ẩn (honeypot), thời gian điền form tối thiểu kiểm bằng token có ký,
// giới hạn 5 lần/giờ theo IP và theo email, nội dung quá nhiều liên kết thì lưu là SPAM và không báo người xử lý.
// Bị ô ẩn hoặc token chặn: phản hồi y như thành công (không giúp bot dò). Trả lời gửi qua MailService, lưu contact_replies.
@Injectable()
export class ContactsService {
  private readonly logger = new Logger(ContactsService.name);
  private readonly secret: string;
  // Thời gian điền form tối thiểu (ms). Test đặt 0 để gửi ngay, rồi đặt lại để thử chặn gửi quá nhanh.
  minFillMs = CONTACT_MIN_FILL_SEC * 1000;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly limits: RateLimitService,
    private readonly mail: MailService,
    private readonly notifications: NotificationsService,
    private readonly settings: SettingsService,
    config: ConfigService<Env, true>,
  ) {
    // Ngữ cảnh riêng: token form không dùng chéo được với JWT hay token tải lên.
    this.secret = `contact-form:${config.get('JWT_ACCESS_SECRET', { infer: true })}`;
  }

  formToken(now = Date.now()): ContactFormTokenDto {
    return { token: signFormToken(this.secret, now) };
  }

  // Trả `false` nếu bị bộ lọc bot bỏ qua (người gọi vẫn trả phản hồi như thành công).
  async create(input: CreateContactInput, ip: string): Promise<boolean> {
    // Bot điền ô ẩn, hoặc không có token / token giả / gửi quá nhanh / token quá cũ: giả vờ thành công, không lưu.
    if (input.website) return false;
    const check = checkFormToken(this.secret, input.formToken, Date.now(), this.minFillMs, CONTACT_TOKEN_TTL_SEC * 1000);
    if (check !== 'ok') return false;

    const byIp = await this.limits.increment('contact', ip, HOUR_SEC);
    const byEmail = input.email ? await this.limits.increment('contact-email', input.email.toLowerCase(), HOUR_SEC) : null;
    const blocked = [byIp, byEmail].find((r) => r && r.count > CONTACTS_PER_HOUR);
    if (blocked) {
      throw new HttpException(
        `Bạn gửi quá nhiều liên hệ, vui lòng thử lại sau ${Math.ceil(blocked.retryAfterSec / 60)} phút`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const subject = stripHtml(input.subject);
    const message = stripHtml(input.message);
    const spam = countLinks(`${subject} ${message}`) > CONTACT_MAX_LINKS;
    const contact = await this.prisma.contact.create({
      data: {
        fullName: stripHtml(input.fullName),
        email: input.email,
        phone: input.phone,
        subject,
        message,
        status: spam ? 'SPAM' : 'NEW',
      },
    });
    await this.audit.record({
      userId: null,
      channel: 'web',
      action: 'contact.create',
      targetType: 'contact',
      targetId: contact.id.toString(),
      params: spam ? { spam: true } : undefined,
      ok: true,
      ip,
    });
    if (!spam) await this.notifyHandlers(contact.id, subject);
    return true;
  }

  async list(user: AuthUser, query: ListContactsQuery): Promise<ContactList> {
    assertPermission(user, 'post:approve');
    // Mặc định không hiện thư rác; chọn lọc "Thư rác" để xem.
    const where: Prisma.ContactWhereInput = { status: query.status ?? { not: 'SPAM' } };
    const [total, contacts] = await Promise.all([
      this.prisma.contact.count({ where }),
      this.prisma.contact.findMany({
        where,
        include: WITH_REPLIES,
        orderBy: { id: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: contacts.map(toContactDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  async updateStatus(
    user: AuthUser,
    id: string,
    status: ContactStatus,
    ip?: string,
  ): Promise<ContactDto> {
    assertPermission(user, 'post:approve');
    const existing = await this.find(id);
    const contact = await this.prisma.contact.update({
      where: { id: existing.id },
      data: { status },
      include: WITH_REPLIES,
    });
    await this.audit.record({
      userId: user.id,
      channel: 'web',
      action: 'contact.update_status',
      targetType: 'contact',
      targetId: contact.id.toString(),
      params: { from: existing.status, to: status },
      ok: true,
      ip,
    });
    return toContactDto(contact);
  }

  // Trả lời: EMAIL gửi tới email người gửi (phải có email); PHONE ghi chú cuộc gọi lại. Thành công thì REPLIED.
  // Gửi email lỗi: vẫn lưu bản trả lời với kết quả lỗi (đã làm sạch), trạng thái giữ nguyên, báo 502 để thử lại.
  async reply(user: AuthUser, id: string, input: ContactReplyInput, ip?: string): Promise<ContactDto> {
    assertPermission(user, 'post:approve');
    const contact = await this.find(id);
    if (contact.status === 'SPAM') throw new BadRequestException('Liên hệ đang ở mục thư rác; chuyển trạng thái trước khi trả lời');
    const body = stripHtml(input.body).trim();
    if (!body) throw new BadRequestException('Chưa nhập nội dung');
    if (input.channel === 'EMAIL' && !contact.email) {
      throw new BadRequestException(
        contact.phone
          ? `Người gửi không để email: hãy gọi lại số ${contact.phone} rồi ghi chú cuộc gọi`
          : 'Người gửi không để email nên không trả lời qua email được',
      );
    }
    let sentOk: boolean | null = null;
    let error: string | null = null;
    if (input.channel === 'EMAIL') {
      try {
        const schoolName = await this.settings.effective('school.name');
        await this.mail.send(contactReplyEmail({ to: contact.email!, fullName: contact.fullName, schoolName, subject: contact.subject, body }));
        sentOk = true;
      } catch (err) {
        sentOk = false;
        error = sanitizeErrorMessage(err instanceof Error ? err.message : String(err)).slice(0, 300);
        this.logger.warn(`Không gửi được email trả lời liên hệ ${contact.id}: ${describeError(err)}`);
      }
    }
    await this.prisma.$transaction([
      this.prisma.contactReply.create({
        data: { contactId: contact.id, channel: input.channel, body, authorId: BigInt(user.id), sentOk, error },
      }),
      ...(sentOk === false ? [] : [this.prisma.contact.update({ where: { id: contact.id }, data: { status: 'REPLIED' } })]),
    ]);
    // Audit không ghi nội dung trả lời hay địa chỉ email.
    await this.audit.record({
      userId: user.id,
      channel: 'web',
      action: 'contact.reply',
      targetType: 'contact',
      targetId: contact.id.toString(),
      params: { channel: input.channel },
      ok: sentOk !== false,
      ip,
    });
    if (sentOk === false) {
      throw new HttpException('Không gửi được email trả lời, vui lòng thử lại sau (bản trả lời đã được lưu)', HttpStatus.BAD_GATEWAY);
    }
    return toContactDto(await this.find(id));
  }

  private async find(id: string): Promise<ContactRow> {
    const contact = await this.prisma.contact.findUnique({ where: { id: parseId(id) }, include: WITH_REPLIES });
    if (!contact) throw new NotFoundException('Không tìm thấy liên hệ');
    return contact;
  }

  // Báo người xử lý liên hệ (post:approve) qua hộp thông báo web; không kèm email/số điện thoại người gửi.
  private async notifyHandlers(contactId: bigint, subject: string): Promise<void> {
    try {
      const handlers = await this.prisma.user.findMany({
        where: {
          status: 'ACTIVE',
          roles: { some: { role: { permissions: { some: { permission: { code: 'post:approve' } } } } } },
        },
        select: { id: true },
      });
      await this.notifications.notify(
        handlers.map((h) => ({ userId: h.id, title: 'Có liên hệ mới', body: `Liên hệ #${contactId}: ${subject.slice(0, 150)}` })),
        'web',
        { category: 'contact_new', ref: { type: 'contact', id: contactId } },
      );
    } catch (err) {
      this.logger.warn(`Không báo được người xử lý liên hệ: ${describeError(err)}`);
    }
  }
}

function toContactDto(contact: ContactRow): ContactDto {
  return {
    id: contact.id.toString(),
    fullName: contact.fullName,
    email: contact.email,
    phone: contact.phone,
    subject: contact.subject,
    message: contact.message,
    status: contact.status,
    createdAt: contact.createdAt.toISOString(),
    replies: contact.replies.map(
      (r): ContactReplyDto => ({
        id: r.id.toString(),
        channel: r.channel as ContactReplyDto['channel'],
        body: r.body,
        authorName: r.author.fullName,
        sentOk: r.sentOk,
        error: r.error,
        createdAt: r.createdAt.toISOString(),
      }),
    ),
  };
}
