import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { EMAIL_CATEGORIES, excerpt, portalLinkFor, type Audience, type EmailCategory, type ImportantQuotaDto } from '@pvh/shared';
import { defang } from '../../common/utils/defang.js';
import { audienceRecipients } from '../notifications/audience-recipients.js';
import { EmailDispatchService } from '../notifications/email-dispatch.service.js';
import { ImportantQuotaService } from '../notifications/important-quota.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  ANNOUNCEMENT_EDIT_HOURS,
  ANNOUNCEMENT_MAX_FILES,
  ANNOUNCEMENT_SCHEDULE_MAX_DAYS,
  ANNOUNCEMENTS_PER_HOUR,
  audienceLabel,
  type AnnouncementDto,
  type AnnouncementRevisionDto,
  type AnnouncementState,
  type AudienceTargetsDto,
  type InboxDto,
  type InboxItemDto,
  type PrivateFileUrlDto,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { sanitizeContent, stripHtml } from '../../common/utils/sanitize-content.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { StorageService } from '../../infrastructure/storage/storage.service.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import { PrivateFilesService, toPrivateFileDto } from '../private-files/private-files.service.js';
import { activeEnrollmentWhere } from '../academic/enrollment.js';
import { audienceTargets, resolveTargetFor, viewerScope, visibleWhere, type TargetInput } from './audience.js';
import { matchAudience, type AudienceMatch } from './audience-match.js';
import type { CreateAnnouncementInput, MarkReadInput, UpdateAnnouncementInput } from './dto/announcements.dto.js';
import { CLASS_NAME_SELECT, classNameOf } from '../academic/class-name.js';
import { GRADE_LEVEL, gradeIdOf, levelOf } from '../academic/grade.js';
import { withHistoryPurge } from '../../infrastructure/database/purge-history.js';

const INBOX_LIMIT = 60;
// Bước 43: dòng notifications là bản sao tin Telegram của thông báo quan trọng → không hiện/đếm trong hộp (null phải giữ lại).
const NOT_ANNOUNCEMENT_COPY = { OR: [{ refType: null }, { refType: { not: 'announcement' } }] } satisfies Prisma.NotificationWhereInput;
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const FILE_READS_PER_MINUTE = 120;
const INCLUDE = {
  grade: GRADE_LEVEL,
  class: { select: { ...CLASS_NAME_SELECT } },
  creator: { select: { fullName: true } },
  attachments: { include: { file: true }, orderBy: { position: 'asc' } },
  _count: { select: { reads: true, revisions: true } },
} satisfies Prisma.AnnouncementInclude;
type AnnouncementRow = Prisma.AnnouncementGetPayload<{ include: typeof INCLUDE }>;

const stateOf = (a: { publishAt: Date; cancelledAt: Date | null }, now = new Date()): AnnouncementState =>
  a.cancelledAt ? 'CANCELLED' : a.publishAt.getTime() > now.getTime() ? 'SCHEDULED' : 'SENT';

// Thông báo theo đối tượng và hộp thông báo trong cổng (bước 20).
// Gửi: announcement:send — giáo viên chỉ cho lớp mình dạy/chủ nhiệm; announcement:manage (BGH) mọi đối tượng.
// Xem: ai đăng nhập cũng có hộp thông báo của mình (thông báo đúng đối tượng + thông báo hệ thống của chính mình).
// Bước 37: sửa (người gửi trong 24 giờ, BGH lúc nào cũng được; lịch sử ở announcement_revisions, trạng thái đã đọc giữ
// nguyên, không đổi đối tượng sau khi gửi), hẹn giờ gửi (chỉ hiện khi publish_at <= hiện tại), tệp/ảnh ở kho riêng tư.
@Injectable()
export class AnnouncementsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly limits: RateLimitService,
    private readonly storage: StorageService,
    private readonly files: PrivateFilesService,
    private readonly importantQuota: ImportantQuotaService,
    private readonly notifications: NotificationsService,
    private readonly email: EmailDispatchService,
  ) {}

  async inbox(user: AuthUser): Promise<InboxDto> {
    const where = await this.inboxWhere(user);
    const uid = BigInt(user.id);
    const [announcements, notifications, unread] = await Promise.all([
      this.prisma.announcement.findMany({
        where,
        include: { ...INCLUDE, reads: { where: { userId: uid }, select: { userId: true } } },
        orderBy: [{ pinned: 'desc' }, { publishAt: 'desc' }, { id: 'desc' }],
        take: INBOX_LIMIT,
      }),
      // Bước 43: tin Telegram của thông báo quan trọng (ref announcement) không hiện lại – chính thông báo đã có trong hộp.
      this.prisma.notification.findMany({ where: { userId: uid, ...NOT_ANNOUNCEMENT_COPY }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: INBOX_LIMIT }),
      this.unreadCount(user, where),
    ]);
    const items: InboxItemDto[] = [
      ...announcements.map((a) => ({
        kind: 'ANNOUNCEMENT' as const,
        id: a.id.toString(),
        title: a.title,
        body: a.content,
        createdAt: a.publishAt.toISOString(),
        read: a.reads.length > 0,
        pinned: a.pinned,
        audienceLabel: audienceLabel(a.audience, levelOf(a), classNameOf(a.class) ?? null),
        senderName: a.creator.fullName,
        editedAt: a.editedAt?.toISOString() ?? null,
        attachments: a.attachments.map((x) => toPrivateFileDto(x.file)),
        important: a.important,
        link: null,
      })),
      ...notifications.map((n) => ({
        kind: 'NOTIFICATION' as const,
        id: n.id.toString(),
        title: n.title,
        body: n.body,
        createdAt: n.createdAt.toISOString(),
        read: n.readAt !== null,
        pinned: false,
        audienceLabel: null,
        senderName: null,
        editedAt: null,
        attachments: [],
        important: false,
        // Bước 45: thông báo hệ thống có loại tin → nút "Mở trang" tới đúng trang trong cổng của người nhận.
        link: n.category && n.category in EMAIL_CATEGORIES ? portalLinkFor(user.roles, n.category as EmailCategory) : null,
      })),
    ]
      // Bước 43: thông báo quan trọng chưa đọc nổi lên đầu, rồi tới mục ghim, rồi mới nhất trước.
      .sort(
        (a, b) =>
          Number(b.important && !b.read) - Number(a.important && !a.read) ||
          Number(b.pinned) - Number(a.pinned) ||
          b.createdAt.localeCompare(a.createdAt),
      )
      .slice(0, INBOX_LIMIT);
    return { items, unread };
  }

  async unreadCount(user: AuthUser, where?: Prisma.AnnouncementWhereInput): Promise<number> {
    const uid = BigInt(user.id);
    const [a, n] = await Promise.all([
      this.prisma.announcement.count({ where: { AND: [where ?? (await this.inboxWhere(user)), { reads: { none: { userId: uid } } }] } }),
      this.prisma.notification.count({ where: { userId: uid, readAt: null, ...NOT_ANNOUNCEMENT_COPY } }),
    ]);
    return a + n;
  }

  // Chỉ đánh dấu được mục mình thấy (thông báo ngoài đối tượng bị bỏ qua) và thông báo hệ thống của chính mình.
  async markRead(user: AuthUser, input: MarkReadInput): Promise<{ unread: number }> {
    const uid = BigInt(user.id);
    const where = await this.inboxWhere(user);
    const ids = input.all ? undefined : (input.announcementIds ?? []).map((i) => BigInt(i));
    if (input.all || (ids && ids.length > 0)) {
      const visible = await this.prisma.announcement.findMany({
        where: { AND: [where, ids ? { id: { in: ids } } : {}, { reads: { none: { userId: uid } } }] },
        select: { id: true },
      });
      if (visible.length) {
        await this.prisma.announcementRead.createMany({ data: visible.map((a) => ({ announcementId: a.id, userId: uid })), skipDuplicates: true });
      }
    }
    const nIds = input.all ? undefined : (input.notificationIds ?? []).map((i) => BigInt(i));
    if (input.all || (nIds && nIds.length > 0)) {
      await this.prisma.notification.updateMany({ where: { userId: uid, readAt: null, id: nIds ? { in: nIds } : undefined }, data: { readAt: new Date() } });
    }
    return { unread: await this.unreadCount(user, where) };
  }

  async targets(user: AuthUser): Promise<AudienceTargetsDto> {
    assertPermission(user, 'announcement:send');
    return audienceTargets(this.prisma, user, can(user, 'announcement:manage'));
  }

  // Thông báo đã gửi/đã hẹn: BGH thấy mọi thông báo, giáo viên thấy thông báo của mình (kèm số người đã đọc).
  async sent(user: AuthUser): Promise<AnnouncementDto[]> {
    assertPermission(user, 'announcement:send');
    const rows = await this.prisma.announcement.findMany({
      where: can(user, 'announcement:manage') ? {} : { createdBy: BigInt(user.id) },
      include: INCLUDE,
      orderBy: [{ publishAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
    return rows.map((r) => this.toDto(r, user));
  }

  // `channel` (bước 39): kế hoạch của Trợ lý AI xác nhận trên Telegram ghi audit kênh telegram.
  async create(user: AuthUser, input: CreateAnnouncementInput, ip?: string, channel: AuditChannel = 'web'): Promise<AnnouncementDto> {
    assertPermission(user, 'announcement:send');
    const target = await resolveTargetFor(this.prisma, user, input, can(user, 'announcement:manage'));
    const { title, content } = this.cleanText(input.title, input.content);
    // Bước 43: giới hạn "quan trọng" kiểm trước khi lưu, chỉ trừ lượt khi lưu thành công.
    if (input.important) await this.importantQuota.assertCanMark(user);
    const now = new Date();
    const publishAt = input.publishAt ? this.futurePublishAt(input.publishAt, now) : now;
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Math.max(now.getTime(), publishAt.getTime())) {
      throw new BadRequestException('Hạn hiển thị phải sau giờ gửi');
    }

    const { count, retryAfterSec } = await this.limits.increment('announcement-send', user.id, 3600);
    if (count > ANNOUNCEMENTS_PER_HOUR) {
      throw new HttpException(`Bạn gửi quá nhiều thông báo, vui lòng thử lại sau ${Math.ceil(retryAfterSec / 60)} phút`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const files = await this.claimFiles(user, input.attachmentIds ?? []);
    const scheduled = publishAt.getTime() > now.getTime();
    const row = await this.prisma.announcement.create({
      data: {
        title,
        content,
        audience: target.audience,
        gradeId: await gradeIdOf(this.prisma, target.gradeLevel),
        classId: target.classId,
        pinned: input.pinned ?? false,
        expiresAt,
        publishAt,
        publishedAt: scheduled ? null : now,
        important: !!input.important,
        createdBy: BigInt(user.id),
        attachments: { create: files.map((f, i) => ({ fileId: f.id, position: i })) },
      },
      include: INCLUDE,
    });
    await this.record(
      user,
      scheduled ? 'announcement.schedule' : 'announcement.create',
      row,
      ip,
      { ...(scheduled ? { publishAt: publishAt.toISOString() } : {}), files: files.length || undefined, important: row.important || undefined },
      channel,
    );
    if (row.important) {
      await this.importantQuota.consume(user);
      // Gửi ngay thì email/Telegram đi ngay; hẹn giờ thì khi tới giờ (activateDue).
      if (!scheduled) await this.dispatchImportant(row);
    }
    return this.toDto(row, user);
  }

  // Bước 39: kiểm một thông báo sẽ gửi (bước trong kế hoạch của Trợ lý AI) mà KHÔNG ghi gì: quyền, đối tượng trong phạm vi,
  // nội dung, giờ gửi; trả nhãn đối tượng và số người nhận để thẻ xác nhận nói rõ. Lúc chạy vẫn đi qua `create` như web.
  async previewCreate(
    user: AuthUser,
    input: CreateAnnouncementInput,
    now = new Date(),
  ): Promise<{ title: string; targetLabel: string; recipients: number; publishAt: string | null; important: boolean; emailRecipients: number }> {
    assertPermission(user, 'announcement:send');
    const target = await resolveTargetFor(this.prisma, user, input, can(user, 'announcement:manage'));
    const { title } = this.cleanText(input.title, input.content);
    if (input.important) await this.importantQuota.assertCanMark(user);
    const publishAt = input.publishAt ? this.futurePublishAt(input.publishAt, now) : null;
    const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
    if (expiresAt && expiresAt.getTime() <= Math.max(now.getTime(), publishAt?.getTime() ?? 0)) {
      throw new BadRequestException('Hạn hiển thị phải sau giờ gửi');
    }
    return {
      title,
      targetLabel: audienceLabel(target.audience, target.gradeLevel, target.className),
      recipients: await this.countRecipients(target),
      publishAt: publishAt?.toISOString() ?? null,
      important: !!input.important,
      emailRecipients: input.important ? await this.countEmailRecipients(target, BigInt(user.id)) : 0,
    };
  }

  // Bước 43: số lần đánh dấu quan trọng còn lại + số người sẽ nhận email (có địa chỉ đã xác minh, chưa tắt loại tin) cho
  // đối tượng đang chọn trong form gửi.
  async importantPreview(user: AuthUser, input: TargetInput): Promise<ImportantQuotaDto & { recipients: number; emailRecipients: number }> {
    assertPermission(user, 'announcement:send');
    const target = await resolveTargetFor(this.prisma, user, input, can(user, 'announcement:manage'));
    return {
      ...(await this.importantQuota.quota(user)),
      recipients: await this.countRecipients(target),
      emailRecipients: await this.countEmailRecipients(target, BigInt(user.id)),
    };
  }

  private async countEmailRecipients(target: { audience: Audience; gradeLevel: number | null; classId: bigint | null }, except: bigint): Promise<number> {
    if (!(await this.email.enabled())) return 0;
    const ids = await audienceRecipients(this.prisma, target, except);
    if (ids.length === 0) return 0;
    return this.prisma.user.count({
      where: {
        id: { in: ids },
        // Địa chỉ dùng: email nhận thông báo đã xác minh; không có thì email đăng nhập đã xác minh (chỉ nhân sự).
        OR: [
          { emails: { some: { purpose: 'NOTIFY', verifiedAt: { not: null }, pausedAt: null } } },
          {
            emails: { some: { purpose: 'LOGIN', verifiedAt: { not: null }, pausedAt: null }, none: { purpose: 'NOTIFY', verifiedAt: { not: null } } },
            roles: { some: { role: { code: { not: 'STUDENT' } } } },
          },
        ],
        notificationPrefs: { none: { category: 'important_announcement', emailEnabled: false } },
      },
    });
  }

  // Bước 43 – thông báo quan trọng đúng lúc hiện ra: người đã liên kết Telegram nhận một tin Telegram (tiêu đề + trích ≤ 200 ký
  // tự, văn bản thuần qua defang, nút xem trên cổng) và email; người chưa liên kết nhận email. Gọi lại không gửi trùng (tin
  // Telegram kiểm theo ref, email duy nhất theo người–loại–nguồn). Hộp thông báo ẩn bản sao Telegram (ref announcement).
  private async dispatchImportant(row: { id: bigint; title: string; content: string; audience: Audience; grade: { level: number } | null; classId: bigint | null; createdBy: bigint }) {
    const recipients = await audienceRecipients(this.prisma, { audience: row.audience, gradeLevel: levelOf(row), classId: row.classId }, row.createdBy);
    if (recipients.length === 0) return;
    const linked = new Set(
      (await this.prisma.user.findMany({ where: { id: { in: recipients }, telegramChatId: { not: null } }, select: { id: true } })).map((u) => u.id),
    );
    const already = new Set(
      (await this.prisma.notification.findMany({ where: { refType: 'announcement', refId: row.id, userId: { in: [...linked] } }, select: { userId: true } })).map((n) => n.userId),
    );
    const title = defang(row.title);
    const body = defang(excerpt(row.content));
    const options = { category: 'important_announcement' as const, important: true, ref: { type: 'announcement', id: row.id } };
    const telegram = [...linked].filter((id) => !already.has(id));
    if (telegram.length) await this.notifications.notify(telegram.map((userId) => ({ userId, title, body })), 'telegram', options);
    const others = recipients.filter((id) => !linked.has(id));
    await this.email.queueEmails(others.map((userId) => ({ userId, title: row.title, body: row.content, ...options })));
  }

  // Bước 39: tìm đối tượng theo chữ người dùng gõ, chỉ trong phạm vi được gửi. Không chắc thì trả lựa chọn để hỏi lại.
  async findAudience(user: AuthUser, query: string): Promise<AudienceMatch> {
    assertPermission(user, 'announcement:send');
    const manageAll = can(user, 'announcement:manage');
    const targets = await audienceTargets(this.prisma, user, manageAll);
    const first = matchAudience(query, targets);
    if (first.status !== 'not_found' || manageAll) return first;
    // Giáo viên gõ đúng tên một lớp có thật nhưng không dạy/chủ nhiệm: báo đúng lý do.
    const all = await audienceTargets(this.prisma, user, true);
    const elsewhere = matchAudience(query, all);
    return elsewhere.status === 'ok' && elsewhere.target.audience === 'CLASS' ? matchAudience(query, targets, true) : first;
  }

  // Số người sẽ thấy thông báo (ước lượng lúc đề xuất): học sinh đang học của lớp/khối; nhân sự đang hoạt động; toàn trường.
  private async countRecipients(target: { audience: string; gradeLevel: number | null; classId: bigint | null }): Promise<number> {
    const staff = { status: 'ACTIVE' as const, roles: { some: { role: { code: { not: 'STUDENT' } } } } };
    if (target.audience === 'CLASS') return this.prisma.classEnrollment.count({ where: activeEnrollmentWhere({ classId: target.classId! }) });
    if (target.audience === 'GRADE') {
      return this.prisma.classEnrollment.count({
        where: activeEnrollmentWhere({ class: { schoolYear: { isCurrent: true }, grade: { level: target.gradeLevel! } } }),
      });
    }
    if (target.audience === 'TEACHERS') return this.prisma.user.count({ where: staff });
    return this.prisma.user.count({ where: { status: 'ACTIVE' } });
  }

  // Sửa thông báo. Đã gửi: người gửi trong 24 giờ, BGH lúc nào cũng được; không đổi đối tượng/giờ gửi. Chưa tới giờ gửi
  // (hoặc đã huỷ hẹn): đổi được cả đối tượng và giờ gửi (hẹn lại). Nội dung cũ vào lịch sử; trạng thái đã đọc giữ nguyên.
  async update(user: AuthUser, id: string, input: UpdateAnnouncementInput, ip?: string): Promise<AnnouncementDto> {
    assertPermission(user, 'announcement:send');
    const row = await this.ownOrManaged(user, id);
    const now = new Date();
    const state = stateOf(row, now);
    if (!this.canEdit(user, row, now)) {
      throw new ForbiddenException(`Đã quá ${ANNOUNCEMENT_EDIT_HOURS} giờ kể từ lúc gửi: chỉ Ban giám hiệu sửa được thông báo này`);
    }
    const data: Prisma.AnnouncementUncheckedUpdateInput = {};
    const changed: string[] = [];

    const audienceTouched =
      (input.audience !== undefined && input.audience !== row.audience) ||
      (input.gradeLevel !== undefined && (input.gradeLevel ?? null) !== levelOf(row)) ||
      (input.classId !== undefined && (input.classId ?? null) !== (row.classId?.toString() ?? null));
    if (audienceTouched) {
      if (state === 'SENT') throw new BadRequestException('Thông báo đã gửi nên không đổi được đối tượng; hãy gửi thông báo mới');
      const target = await resolveTargetFor(
        this.prisma,
        user,
        {
          audience: input.audience ?? row.audience,
          gradeLevel: input.gradeLevel === undefined ? levelOf(row) : input.gradeLevel,
          classId: input.classId === undefined ? row.classId?.toString() : input.classId,
        },
        can(user, 'announcement:manage'),
      );
      Object.assign(data, { audience: target.audience, gradeId: await gradeIdOf(this.prisma, target.gradeLevel), classId: target.classId });
      changed.push('audience');
    }

    let revision: { title: string; content: string } | null = null;
    if (input.title !== undefined || input.content !== undefined) {
      const { title, content } = this.cleanText(input.title ?? row.title, input.content ?? row.content);
      if (title !== row.title || content !== row.content) {
        revision = { title: row.title, content: row.content };
        data.title = title;
        data.content = content;
        changed.push('content');
      }
    }
    if (input.pinned !== undefined && input.pinned !== row.pinned) {
      data.pinned = input.pinned;
      changed.push('pinned');
    }
    // Bước 43: thường → quan trọng trừ một lượt (giáo viên) và gửi một lần cho người chưa nhận; quan trọng → thường không gửi gì.
    const markImportant = input.important === true && !row.important;
    if (input.important !== undefined && input.important !== row.important) {
      if (markImportant) await this.importantQuota.assertCanMark(user);
      data.important = input.important;
      changed.push('important');
    }

    let publishAt = row.publishAt;
    if (input.publishAt !== undefined) {
      const wanted = input.publishAt ? this.futurePublishAt(input.publishAt, now) : now;
      if (wanted.getTime() !== row.publishAt.getTime() || row.cancelledAt) {
        if (state === 'SENT') throw new BadRequestException('Thông báo đã gửi nên không đổi được giờ gửi');
        publishAt = wanted;
        const sendNow = wanted.getTime() <= now.getTime();
        Object.assign(data, { publishAt: wanted, cancelledAt: null, publishedAt: sendNow ? now : null });
        changed.push('publishAt');
      }
    }
    if (input.expiresAt !== undefined) {
      const expiresAt = input.expiresAt ? new Date(input.expiresAt) : null;
      if (expiresAt && expiresAt.getTime() <= Math.max(now.getTime(), publishAt.getTime())) {
        throw new BadRequestException('Hạn hiển thị phải sau giờ gửi');
      }
      if ((expiresAt?.getTime() ?? null) !== (row.expiresAt?.getTime() ?? null)) {
        data.expiresAt = expiresAt;
        changed.push('expiresAt');
      }
    } else if (row.expiresAt && row.expiresAt.getTime() <= publishAt.getTime()) {
      // Dời giờ gửi ra sau hạn hiển thị cũ mà không đặt hạn mới.
      throw new BadRequestException('Hạn hiển thị phải sau giờ gửi');
    }

    // Tệp/ảnh: danh sách mới thay danh sách cũ; tệp đã gắn giữ nguyên, tệp mới phải của chính người sửa; tệp bỏ ra bị xoá.
    let removedFiles: bigint[] = [];
    let attachments: { fileId: bigint; position: number }[] | null = null;
    if (input.attachmentIds !== undefined) {
      const current = row.attachments.map((a) => a.fileId.toString());
      const wanted = [...new Set(input.attachmentIds)];
      if (wanted.join(',') !== current.join(',')) {
        const fresh = await this.claimFiles(user, wanted.filter((w) => !current.includes(w)));
        attachments = wanted.map((w, i) => ({ fileId: BigInt(w), position: i }));
        removedFiles = row.attachments.filter((a) => !wanted.includes(a.fileId.toString())).map((a) => a.fileId);
        if (fresh.length + current.length - removedFiles.length !== wanted.length) throw new BadRequestException('Có tệp không hợp lệ');
        changed.push('attachments');
      }
    }

    if (changed.length === 0) return this.toDto(row, user);
    if (state === 'SENT' && changed.some((c) => c === 'content' || c === 'attachments')) data.editedAt = now;
    const updated = await this.prisma.$transaction(async (tx) => {
      if (revision) await tx.announcementRevision.create({ data: { announcementId: row.id, ...revision, editedBy: BigInt(user.id) } });
      if (attachments) {
        await tx.announcementAttachment.deleteMany({ where: { announcementId: row.id } });
        await tx.announcementAttachment.createMany({ data: attachments.map((a) => ({ announcementId: row.id, ...a })) });
      }
      return tx.announcement.update({ where: { id: row.id }, data, include: INCLUDE });
    });
    await this.files.purge(removedFiles);
    await this.record(user, 'announcement.update', updated, ip, { fields: changed, state });
    if (markImportant) await this.importantQuota.consume(user);
    // Sửa trong 24 giờ KHÔNG gửi email lần hai; chỉ gửi khi vừa chuyển sang quan trọng (đã hiện ra) hoặc vừa được gửi ngay.
    const visibleNow = updated.publishedAt !== null && !updated.cancelledAt && updated.publishAt.getTime() <= now.getTime();
    if (updated.important && visibleNow && (markImportant || (row.publishedAt === null && updated.publishedAt !== null))) {
      await this.dispatchImportant(updated);
    }
    return this.toDto(updated, user);
  }

  // Huỷ hẹn giờ: chỉ khi chưa tới giờ gửi. Thông báo không bao giờ hiện; hẹn lại bằng cách sửa giờ gửi.
  async cancel(user: AuthUser, id: string, ip?: string): Promise<AnnouncementDto> {
    assertPermission(user, 'announcement:send');
    const row = await this.ownOrManaged(user, id);
    const { count } = await this.prisma.announcement.updateMany({
      where: { id: row.id, cancelledAt: null, publishAt: { gt: new Date() } },
      data: { cancelledAt: new Date() },
    });
    if (count !== 1) throw new ConflictException('Chỉ huỷ được thông báo đang hẹn giờ, chưa tới giờ gửi');
    const updated = await this.prisma.announcement.findUniqueOrThrow({ where: { id: row.id }, include: INCLUDE });
    await this.record(user, 'announcement.cancel', updated, ip);
    return this.toDto(updated, user);
  }

  // Lịch sử sửa (nội dung trước mỗi lần sửa), mới nhất trước: người gửi và BGH.
  async revisions(user: AuthUser, id: string): Promise<AnnouncementRevisionDto[]> {
    assertPermission(user, 'announcement:send');
    const row = await this.ownOrManaged(user, id);
    const rows = await this.prisma.announcementRevision.findMany({
      where: { announcementId: row.id },
      include: { editor: { select: { fullName: true } } },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    });
    return rows.map((r) => ({ id: r.id.toString(), title: r.title, content: r.content, editorName: r.editor.fullName, createdAt: r.createdAt.toISOString() }));
  }

  // URL đọc tệp/ảnh (ký sẵn 5 phút): người thấy thông báo trong hộp thư, người gửi và BGH. Người khác: 404.
  async fileUrl(user: AuthUser, id: string, fileId: string): Promise<PrivateFileUrlDto> {
    const link = await this.prisma.announcementAttachment.findFirst({
      where: { announcementId: parseId(id), fileId: parseId(fileId) },
      include: { file: true, announcement: { select: { createdBy: true } } },
    });
    const visible =
      !!link &&
      ((can(user, 'announcement:send') && (link.announcement.createdBy.toString() === user.id || can(user, 'announcement:manage'))) ||
        (await this.prisma.announcement.count({ where: { AND: [{ id: link.announcementId }, await this.inboxWhere(user)] } })) > 0);
    if (!link || !visible) throw new NotFoundException('Không tìm thấy tệp');
    const { count } = await this.limits.increment('announcement-file', user.id, 60);
    if (count > FILE_READS_PER_MINUTE) throw new HttpException('Mở tệp quá nhiều lần, thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    // Ảnh xem ngay trong trang; tệp tài liệu luôn tải về.
    return this.files.readUrl(link.file, !link.file.mimeType.startsWith('image/'));
  }

  // Người gửi xoá thông báo của mình; BGH xoá được mọi thông báo. Tệp/ảnh ở kho riêng tư bị xoá theo.
  async remove(user: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(user, 'announcement:send');
    const row = await this.ownOrManaged(user, id, 'Bạn chỉ xoá được thông báo do mình gửi');
    await withHistoryPurge(this.prisma, (tx) => tx.announcement.delete({ where: { id: row.id } }));
    await this.files.purge(row.attachments.map((a) => a.fileId));
    await this.record(user, 'announcement.delete', row, ip);
  }

  // Bộ lập lịch (mỗi phút, và quét bù khi khởi động): ghi nhận các thông báo hẹn giờ đã tới giờ gửi. Người nhận thấy thông
  // báo đúng giờ vì hộp thư lọc theo publish_at lúc truy vấn; bước này chỉ đánh dấu đã gửi và ghi audit.
  async activateDue(now = new Date()): Promise<number> {
    const due = await this.prisma.announcement.findMany({
      where: { publishedAt: null, cancelledAt: null, publishAt: { lte: now } },
      include: INCLUDE,
      take: 200,
    });
    let activated = 0;
    for (const row of due) {
      const { count } = await this.prisma.announcement.updateMany({ where: { id: row.id, publishedAt: null, cancelledAt: null }, data: { publishedAt: now } });
      if (count !== 1) continue;
      activated++;
      // Bước 43: thông báo quan trọng hẹn giờ → email/Telegram đúng lúc hiện ra (đã huỷ hẹn thì không tới đây).
      if (row.important) await this.dispatchImportant(row);
      await this.audit.record({
        userId: null,
        channel: 'scheduler',
        action: 'announcement.publish',
        targetType: 'announcement',
        targetId: row.id.toString(),
        params: { audience: audienceLabel(row.audience, levelOf(row), classNameOf(row.class) ?? null) },
        ok: true,
      });
    }
    return activated;
  }

  // Thông báo đúng đối tượng của người xem, đã tới giờ gửi, chưa huỷ hẹn, còn hạn hiển thị.
  private async inboxWhere(user: AuthUser): Promise<Prisma.AnnouncementWhereInput> {
    const scope = await viewerScope(this.prisma, user, can(user, 'announcement:manage'));
    const now = new Date();
    return {
      AND: [
        visibleWhere<Prisma.AnnouncementWhereInput>(scope, user.id),
        { publishAt: { lte: now }, cancelledAt: null },
        { OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] },
      ],
    };
  }

  private async ownOrManaged(user: AuthUser, id: string, message = 'Bạn chỉ sửa được thông báo do mình gửi'): Promise<AnnouncementRow> {
    const row = await this.prisma.announcement.findUnique({ where: { id: parseId(id) }, include: INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy thông báo');
    if (row.createdBy.toString() !== user.id && !can(user, 'announcement:manage')) throw new ForbiddenException(message);
    return row;
  }

  // Người gửi: trước giờ gửi, và tới 24 giờ sau giờ gửi. BGH: lúc nào cũng được.
  private canEdit(user: AuthUser, row: AnnouncementRow, now = new Date()): boolean {
    if (can(user, 'announcement:manage')) return true;
    if (row.createdBy.toString() !== user.id || !can(user, 'announcement:send')) return false;
    return now.getTime() - row.publishAt.getTime() <= ANNOUNCEMENT_EDIT_HOURS * HOUR_MS;
  }

  private cleanText(rawTitle: string, rawContent: string): { title: string; content: string } {
    const content = sanitizeContent(rawContent, (url) => this.storage.mediaKindOfUrl(url));
    if (!stripHtml(content).trim() && !/<(img|video)\b/i.test(content)) throw new BadRequestException('Nội dung trống sau khi làm sạch');
    const title = stripHtml(rawTitle).trim();
    if (!title) throw new BadRequestException('Chưa nhập tiêu đề');
    return { title, content };
  }

  private futurePublishAt(value: string, now: Date): Date {
    const at = new Date(value);
    if (at.getTime() <= now.getTime()) throw new BadRequestException('Giờ gửi phải ở tương lai; muốn gửi ngay thì để trống');
    if (at.getTime() > now.getTime() + ANNOUNCEMENT_SCHEDULE_MAX_DAYS * DAY_MS) {
      throw new BadRequestException(`Chỉ hẹn giờ gửi trong vòng ${ANNOUNCEMENT_SCHEDULE_MAX_DAYS} ngày tới`);
    }
    return at;
  }

  private claimFiles(user: AuthUser, ids: string[]) {
    if (ids.length > ANNOUNCEMENT_MAX_FILES) throw new BadRequestException(`Tối đa ${ANNOUNCEMENT_MAX_FILES} tệp mỗi thông báo`);
    return this.files.claim(user, ids, 'ANNOUNCEMENT');
  }

  private toDto(a: AnnouncementRow, viewer: AuthUser): AnnouncementDto {
    return {
      id: a.id.toString(),
      title: a.title,
      content: a.content,
      audience: a.audience,
      gradeLevel: levelOf(a),
      classId: a.classId?.toString() ?? null,
      className: classNameOf(a.class) ?? null,
      audienceLabel: audienceLabel(a.audience, levelOf(a), classNameOf(a.class) ?? null),
      pinned: a.pinned,
      expiresAt: a.expiresAt?.toISOString() ?? null,
      createdAt: a.createdAt.toISOString(),
      createdById: a.createdBy.toString(),
      createdByName: a.creator.fullName,
      readCount: a._count.reads,
      publishAt: a.publishAt.toISOString(),
      state: stateOf(a),
      editedAt: a.editedAt?.toISOString() ?? null,
      revisionCount: a._count.revisions,
      important: a.important,
      attachments: a.attachments.map((x) => toPrivateFileDto(x.file)),
      canEdit: this.canEdit(viewer, a),
    };
  }

  private record(
    user: AuthUser,
    action: string,
    row: AnnouncementRow,
    ip: string | undefined,
    extra: Record<string, unknown> = {},
    channel: AuditChannel = 'web',
  ) {
    return this.audit.record({
      userId: user.id,
      channel,
      action,
      targetType: 'announcement',
      targetId: row.id.toString(),
      params: { title: row.title, audience: audienceLabel(row.audience, levelOf(row), classNameOf(row.class) ?? null), ...extra },
      ok: true,
      ip,
    });
  }
}
