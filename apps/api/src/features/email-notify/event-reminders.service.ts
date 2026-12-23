import { Injectable, Logger } from '@nestjs/common';
import { audienceLabel, EVENT_REMIND_MAX, EVENT_REMIND_OPTIONS, EVENT_RESCHEDULE_MIN_SHIFT_MIN } from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { audienceRecipients } from '../notifications/audience-recipients.js';
import { NotificationsService, type NotificationInput } from '../notifications/notifications.service.js';
import { CLASS_NAME_SELECT, classNameOf, type ClassNameParts } from '../academic/class-name.js';
import { GRADE_LEVEL, levelOf } from '../academic/grade.js';

const MAX_OFFSET_MIN = Math.max(...EVENT_REMIND_OPTIONS);
const TWO_HOURS = 2 * 3600_000;

export const vnDateTime = (d: Date): string => {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
      .formatToParts(d)
      .map((x) => [x.type, x.value]),
  );
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`;
};

// Mốc nhắc hợp lệ, không trùng, tối đa 2, và CHƯA QUA lúc tạo/sửa (mốc đã qua bị bỏ, không gửi bù).
export function upcomingOffsets(offsets: readonly number[], startAt: Date, now: Date): number[] {
  const valid = [...new Set(offsets)].filter((o) => (EVENT_REMIND_OPTIONS as readonly number[]).includes(o));
  return valid
    .filter((o) => startAt.getTime() - o * 60_000 > now.getTime())
    .sort((a, b) => b - a)
    .slice(0, EVENT_REMIND_MAX);
}

// Mốc nhắc lưu ở bảng event_remind_offsets; phần còn lại của mã dùng mảng số phút, mốc xa trước.
export const REMIND_OFFSETS = { select: { offsetMinutes: true }, orderBy: { offsetMinutes: 'desc' } } as const;
export const offsetsOf = (event: { remindOffsets: { offsetMinutes: number }[] }): number[] => event.remindOffsets.map((o) => o.offsetMinutes);
export const offsetRows = (offsets: number[]) => offsets.map((offsetMinutes) => ({ offsetMinutes }));

type EventRow = {
  id: bigint;
  title: string;
  location: string | null;
  startAt: Date;
  audience: 'SCHOOL' | 'GRADE' | 'CLASS' | 'TEACHERS';
  grade: { level: number } | null;
  classId: bigint | null;
  important: boolean;
  class: ClassNameParts | null;
};

// Bước 43 – nhắc sự kiện trước giờ (quét mỗi phút cùng các nội dung hẹn giờ khác, quét bù khi khởi động).
// - Người nhận theo đối tượng của sự kiện (audienceRecipients). Chống trùng bằng event_reminders (sự kiện, người, mốc, giờ bắt
//   đầu lúc nhắc): đổi giờ thì nhắc theo giờ mới, quét hai lần không gửi lặp.
// - Kênh: hộp thông báo web hoặc Telegram (người đã liên kết) + email theo pickChannels (loại event_reminder, `important` của
//   sự kiện). Email hết hạn lúc sự kiện bắt đầu; giờ yên lặng không dời quá lúc bắt đầu − 2 giờ.
// - Đổi giờ sau khi đã nhắc (lệch ≥ 15 phút): một thư "Sự kiện đổi giờ" cho người đã được nhắc, gộp các lần sửa trong 10 phút.
@Injectable()
export class EventRemindersService {
  private readonly logger = new Logger(EventRemindersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsService,
  ) {}

  async scan(now = new Date()): Promise<number> {
    let sent = 0;
    try {
      sent += await this.remindDue(now);
    } catch (err) {
      this.logger.error(`Không nhắc được sự kiện: ${describeError(err)}`);
    }
    try {
      sent += await this.rescheduleNotices(now);
    } catch (err) {
      this.logger.error(`Không báo được sự kiện đổi giờ: ${describeError(err)}`);
    }
    return sent;
  }

  private async remindDue(now: Date): Promise<number> {
    const events = await this.prisma.event.findMany({
      where: { startAt: { gt: now, lte: new Date(now.getTime() + MAX_OFFSET_MIN * 60_000 + 60_000) }, remindOffsets: { some: {} } },
      include: { class: { select: { ...CLASS_NAME_SELECT } }, grade: GRADE_LEVEL, remindOffsets: REMIND_OFFSETS },
      take: 200,
    });
    let total = 0;
    for (const event of events) {
      for (const offset of offsetsOf(event)) {
        if (event.startAt.getTime() - offset * 60_000 > now.getTime()) continue;
        total += await this.remind(event, offset, now);
      }
    }
    return total;
  }

  private async remind(event: EventRow, offset: number, now: Date): Promise<number> {
    const recipients = await audienceRecipients(this.prisma, { audience: event.audience, gradeLevel: levelOf(event), classId: event.classId });
    if (recipients.length === 0) return 0;
    const created = await this.prisma.eventReminder.createManyAndReturn({
      data: recipients.map((userId) => ({ eventId: event.id, userId, offsetMin: offset, startAt: event.startAt })),
      skipDuplicates: true,
      select: { userId: true },
    });
    if (created.length === 0) return 0;
    await this.send(
      event,
      created.map((c) => c.userId),
      { title: `Nhắc sự kiện: ${event.title}`, mark: `${offset}:${event.startAt.getTime()}` },
      now,
    );
    return created.length;
  }

  // Sự kiện đã đổi giờ (EventsService ghi rescheduled_from + hạn gộp 10 phút): báo người đã được nhắc với giờ cũ.
  private async rescheduleNotices(now: Date): Promise<number> {
    const due = await this.prisma.event.findMany({
      where: { rescheduleNoticeAt: { lte: now } },
      include: { class: { select: { ...CLASS_NAME_SELECT } }, grade: GRADE_LEVEL },
      take: 50,
    });
    let total = 0;
    for (const event of due) {
      const from = event.rescheduledFrom;
      const { count } = await this.prisma.event.updateMany({
        where: { id: event.id, rescheduleNoticeAt: event.rescheduleNoticeAt },
        data: { rescheduleNoticeAt: null, rescheduledFrom: null },
      });
      if (count !== 1 || !from || event.startAt.getTime() <= now.getTime()) continue;
      if (Math.abs(event.startAt.getTime() - from.getTime()) < EVENT_RESCHEDULE_MIN_SHIFT_MIN * 60_000) continue;
      const reminded = await this.prisma.eventReminder.findMany({
        where: { eventId: event.id, startAt: { not: event.startAt } },
        distinct: ['userId'],
        select: { userId: true },
      });
      if (reminded.length === 0) continue;
      await this.send(
        event,
        reminded.map((r) => r.userId),
        { title: `Sự kiện đổi giờ: ${event.title}`, mark: `reschedule:${event.startAt.getTime()}`, prefix: `Giờ cũ ${vnDateTime(from)}. ` },
        now,
      );
      total += reminded.length;
    }
    return total;
  }

  private async send(event: EventRow, userIds: bigint[], text: { title: string; mark: string; prefix?: string }, now: Date): Promise<void> {
    const body = [
      `${text.prefix ?? ''}Bắt đầu ${vnDateTime(event.startAt)}`,
      event.location ? `Địa điểm: ${event.location}` : null,
      `Dành cho: ${audienceLabel(event.audience, levelOf(event), classNameOf(event.class) ?? null)}`,
    ]
      .filter(Boolean)
      .join(' · ');
    const linked = new Set(
      (await this.prisma.user.findMany({ where: { id: { in: userIds }, telegramChatId: { not: null } }, select: { id: true } })).map((u) => u.id),
    );
    const options = {
      category: 'event_reminder' as const,
      important: event.important,
      ref: { type: 'event', id: event.id },
      mark: text.mark,
      expiresAt: event.startAt,
      latest: new Date(Math.max(now.getTime(), event.startAt.getTime() - TWO_HOURS)),
    };
    const entry = (userId: bigint): NotificationInput => ({ userId, title: text.title, body });
    const tg = userIds.filter((id) => linked.has(id));
    const web = userIds.filter((id) => !linked.has(id));
    if (tg.length) await this.notifications.notify(tg.map(entry), 'telegram', options);
    if (web.length) await this.notifications.notify(web.map(entry), 'web', options);
  }
}
