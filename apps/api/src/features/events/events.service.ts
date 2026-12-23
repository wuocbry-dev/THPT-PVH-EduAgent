import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { audienceLabel, EVENT_RESCHEDULE_DEBOUNCE_MIN, type AudienceTargetsDto, type EventDto } from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { stripHtml } from '../../common/utils/sanitize-content.js';
import type { Event, Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RevalidateService } from '../../infrastructure/revalidate/revalidate.service.js';
import { audienceTargets, resolveTarget, viewerScope, visibleWhere } from '../announcements/audience.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import { offsetRows, offsetsOf, REMIND_OFFSETS, upcomingOffsets } from '../email-notify/event-reminders.service.js';
import { ImportantQuotaService } from '../notifications/important-quota.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type {
  CreateEventInput,
  ListEventsQuery,
  UpdateEventInput,
} from './dto/events.dto.js';
import { CLASS_NAME_SELECT, classNameOf } from '../academic/class-name.js';
import { GRADE_LEVEL, gradeIdOf, levelOf } from '../academic/grade.js';

const MAX_LIST = 300;
const WITH_CLASS = { class: { select: { ...CLASS_NAME_SELECT } }, grade: GRADE_LEVEL, remindOffsets: REMIND_OFFSETS } satisfies Prisma.EventInclude;
type EventRow = Prisma.EventGetPayload<{ include: typeof WITH_CLASS }>;

// F15 – lịch sự kiện của trường. Xem: công khai (chỉ sự kiện toàn trường); trong cổng thêm sự kiện theo khối/lớp/chỉ
// nhân sự đúng đối tượng (bước 20). Thêm/sửa/xóa: cần post:approve (biên tập, BGH).
@Injectable()
export class EventsService {
  private readonly removedListeners: ((eventId: bigint) => Promise<unknown>)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly revalidate: RevalidateService,
    private readonly important: ImportantQuotaService,
    private readonly settings: SettingsService,
  ) {}

  // Module khác nối vào việc xoá sự kiện (mạng xã hội: huỷ bài đang hẹn). Listener lỗi thì sự kiện chưa bị xoá.
  onRemoved(listener: (eventId: bigint) => Promise<unknown>): void {
    this.removedListeners.push(listener);
  }

  // Bước 43: mốc nhắc mặc định của trường (`notify.event_default_offsets`, vd. "1440").
  private async defaultOffsets(): Promise<number[]> {
    const raw = await this.settings.effective('notify.event_default_offsets');
    return raw
      .split(',')
      .map((x) => Number(x.trim()))
      .filter((n) => Number.isInteger(n) && n > 0);
  }

  async list(query: ListEventsQuery): Promise<EventDto[]> {
    return this.find(query, { audience: 'SCHOOL' });
  }

  async mine(user: AuthUser, query: ListEventsQuery): Promise<EventDto[]> {
    const scope = await viewerScope(this.prisma, user, can(user, 'post:approve'));
    return this.find(query, visibleWhere<Prisma.EventWhereInput>(scope, user.id));
  }

  async targets(user: AuthUser): Promise<AudienceTargetsDto> {
    assertPermission(user, 'post:approve');
    return audienceTargets(this.prisma, user, true);
  }

  private async find(query: ListEventsQuery, where: Prisma.EventWhereInput): Promise<EventDto[]> {
    const from = query.from ? new Date(query.from) : new Date();
    const events = await this.prisma.event.findMany({
      where: {
        AND: [
          where,
          // Giao với khoảng [from, to]: chưa kết thúc trước from và đã bắt đầu trước to.
          { endAt: { gte: from }, startAt: query.to ? { lte: new Date(query.to) } : undefined },
        ],
      },
      include: WITH_CLASS,
      orderBy: [{ startAt: 'asc' }, { id: 'asc' }],
      take: MAX_LIST,
    });
    return events.map(toEventDto);
  }

  // Người có post:approve đặt được mọi đối tượng (lớp phải thuộc năm học hiện hành).
  private async target(user: AuthUser, input: { audience?: EventDto['audience']; gradeLevel?: number | null; classId?: string | null }) {
    const t = resolveTarget({ ...input, audience: input.audience ?? 'SCHOOL' }, await audienceTargets(this.prisma, user, true));
    return { audience: t.audience, gradeId: await gradeIdOf(this.prisma, t.gradeLevel), classId: t.classId };
  }

  // Bước 39: kiểm một sự kiện sẽ tạo (bước trong kế hoạch của Trợ lý AI) mà không ghi gì: quyền và đối tượng.
  async previewCreate(
    user: AuthUser,
    input: CreateEventInput,
    now = new Date(),
  ): Promise<{ title: string; targetLabel: string; remindOffsets: number[]; important: boolean }> {
    assertPermission(user, 'post:approve');
    const t = resolveTarget({ ...input, audience: input.audience ?? 'SCHOOL' }, await audienceTargets(this.prisma, user, true));
    const title = stripHtml(input.title).trim();
    if (!title) throw new BadRequestException('Chưa nhập tên sự kiện');
    if (input.important) await this.important.assertCanMark(user);
    return {
      title,
      targetLabel: audienceLabel(t.audience, t.gradeLevel, t.className),
      remindOffsets: upcomingOffsets(input.remindOffsets ?? (await this.defaultOffsets()), input.startAt, now),
      important: !!input.important,
    };
  }

  // `channel` (bước 39): kế hoạch của Trợ lý AI xác nhận trên Telegram ghi audit kênh telegram.
  async create(
    user: AuthUser,
    input: CreateEventInput,
    ip?: string,
    channel: AuditChannel = 'web',
  ): Promise<EventDto> {
    assertPermission(user, 'post:approve');
    const target = await this.target(user, input);
    if (input.important) await this.important.assertCanMark(user);
    const event = await this.prisma.event.create({
      data: {
        title: stripHtml(input.title),
        location: input.location ? stripHtml(input.location) : null,
        startAt: input.startAt,
        endAt: input.endAt,
        createdBy: BigInt(user.id),
        ...target,
        // Mốc đã qua lúc tạo bị bỏ (không gửi bù).
        remindOffsets: { create: offsetRows(upcomingOffsets(input.remindOffsets ?? (await this.defaultOffsets()), input.startAt, new Date())) },
        important: !!input.important,
      },
      include: WITH_CLASS,
    });
    if (event.important) await this.important.consume(user);
    await this.record(user, 'create', event, ip, { title: event.title, important: event.important || undefined, remind: offsetsOf(event) }, channel);
    return toEventDto(event);
  }

  async update(
    user: AuthUser,
    id: string,
    input: UpdateEventInput,
    ip?: string,
  ): Promise<EventDto> {
    assertPermission(user, 'post:approve');
    const existing = await this.findOrThrow(id);
    const startAt = input.startAt ?? existing.startAt;
    const endAt = input.endAt ?? existing.endAt;
    if (endAt <= startAt) {
      throw new BadRequestException(
        'Thời điểm kết thúc phải sau thời điểm bắt đầu',
      );
    }
    const markImportant = input.important === true && !existing.important;
    if (markImportant) await this.important.assertCanMark(user);
    const now = new Date();
    // Đổi giờ sau khi đã nhắc: ghi giờ cũ (giữ giờ của lần đổi đầu) + hạn gộp 10 phút → một thư "Sự kiện đổi giờ".
    const moved = startAt.getTime() !== existing.startAt.getTime();
    const reminded = moved ? await this.prisma.eventReminder.count({ where: { eventId: existing.id } }) : 0;
    const offsets = input.remindOffsets !== undefined || moved ? upcomingOffsets(input.remindOffsets ?? offsetsOf(existing), startAt, now) : undefined;
    const event = await this.prisma.event.update({
      where: { id: existing.id },
      data: {
        remindOffsets: offsets ? { deleteMany: {}, create: offsetRows(offsets) } : undefined,
        important: input.important === undefined ? undefined : input.important,
        ...(reminded > 0
          ? { rescheduledFrom: existing.rescheduledFrom ?? existing.startAt, rescheduleNoticeAt: new Date(now.getTime() + EVENT_RESCHEDULE_DEBOUNCE_MIN * 60_000) }
          : {}),
        title: input.title === undefined ? undefined : stripHtml(input.title),
        location:
          input.location === undefined
            ? undefined
            : input.location
              ? stripHtml(input.location)
              : null,
        startAt,
        endAt,
        ...(input.audience === undefined ? {} : await this.target(user, input)),
      },
      include: WITH_CLASS,
    });
    if (markImportant) await this.important.consume(user);
    await this.record(user, 'update', event, ip, { fields: Object.keys(input) });
    return toEventDto(event);
  }

  async remove(user: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(user, 'post:approve');
    const existing = await this.findOrThrow(id);
    // Chạy trước khi xoá để listener còn tìm được bản ghi gắn với sự kiện.
    for (const listener of this.removedListeners) await listener(existing.id);
    await this.prisma.event.delete({ where: { id: existing.id } });
    // Bước 43: email nhắc còn chờ của sự kiện đã xoá thì thôi gửi.
    await this.prisma.emailDelivery.updateMany({
      where: { refType: 'event', refId: existing.id, status: 'QUEUED' },
      data: { status: 'SKIPPED', error: 'Sự kiện đã bị xoá' },
    });
    await this.record(user, 'delete', existing, ip, { title: existing.title });
  }

  private async findOrThrow(id: string): Promise<EventRow> {
    const event = await this.prisma.event.findUnique({
      where: { id: parseId(id) },
      include: WITH_CLASS,
    });
    if (!event) throw new NotFoundException('Không tìm thấy sự kiện');
    return event;
  }

  private async record(
    user: AuthUser,
    action: string,
    event: Event,
    ip: string | undefined,
    params: Record<string, unknown>,
    channel: AuditChannel = 'web',
  ): Promise<void> {
    await this.audit.record({
      userId: user.id,
      channel,
      action: `event.${action}`,
      targetType: 'event',
      targetId: event.id.toString(),
      params,
      ok: true,
      ip,
    });
    // Trang /lich-su-kien của website công khai được cache theo tag "events".
    await this.revalidate.revalidate('events');
  }
}

function toEventDto(event: EventRow): EventDto {
  return {
    id: event.id.toString(),
    title: event.title,
    location: event.location,
    startAt: event.startAt.toISOString(),
    endAt: event.endAt.toISOString(),
    audience: event.audience,
    gradeLevel: levelOf(event),
    classId: event.classId?.toString() ?? null,
    className: classNameOf(event.class) ?? null,
    remindOffsets: offsetsOf(event),
    important: event.important,
  };
}
