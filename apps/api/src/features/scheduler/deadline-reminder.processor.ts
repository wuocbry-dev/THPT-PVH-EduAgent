import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { PENDING_ASSIGNEE } from '../tasks/task-where.js';

const HOUR_MS = 60 * 60 * 1000;
type RemindType = 'BEFORE_DUE' | 'OVERDUE';

export interface DeadlineScanResult {
  overdueNotified: number;
  dueSoonNotified: number;
}

const fmt = (d: Date) =>
  d.toLocaleString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour12: false });

// A06 – quét công việc: báo quá hạn và nhắc từng người nhận chưa xong trước hạn X giờ (X = reminder.hours_before).
// Mỗi mốc nhắc chỉ gửi một lần cho mỗi người nhận của việc: khoá chính của task_reminders là (người nhận của việc, mốc nhắc) và
// việc ghi mốc nhắc dùng createMany skipDuplicates nên hai lần quét chạy chồng nhau cũng không nhắc trùng.
@Injectable()
export class DeadlineReminderProcessor {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditLogService,
  ) {}

  async run(now = new Date()): Promise<DeadlineScanResult> {
    const hours = Number(await this.settings.effective('reminder.hours_before')) || 24;
    const result: DeadlineScanResult = { overdueNotified: 0, dueSoonNotified: 0 };

    // 1. Việc quá hạn mà chưa xong (trạng thái tính lúc truy vấn): báo một lần cho từng người nhận chưa xong.
    const overdue = await this.prisma.task.findMany({
      where: { assignees: { some: PENDING_ASSIGNEE }, dueAt: { lt: now } },
      include: { assignees: { where: PENDING_ASSIGNEE, select: { id: true, userId: true } } },
    });
    for (const task of overdue) {
      for (const a of task.assignees) {
        if (!(await this.firstReminder(a.id, 'OVERDUE'))) continue;
        result.overdueNotified++;
        await this.notifications.notify([
          {
            userId: a.userId,
            title: 'Công việc đã quá hạn',
            body: `Việc "${task.title}" đã quá hạn từ ${fmt(task.dueAt)}.`,
          },
        ], 'telegram', { category: 'task_reminder', ref: { type: 'task', id: task.id }, mark: 'overdue' });
      }
    }

    // 2. Việc sắp đến hạn trong X giờ tới: nhắc một lần cho từng người nhận chưa xong.
    const dueSoon = await this.prisma.task.findMany({
      where: {
        assignees: { some: PENDING_ASSIGNEE },
        dueAt: { gte: now, lte: new Date(now.getTime() + hours * HOUR_MS) },
      },
      include: { assignees: { where: PENDING_ASSIGNEE, select: { id: true, userId: true } } },
    });
    for (const task of dueSoon) {
      for (const a of task.assignees) {
        if (!(await this.firstReminder(a.id, 'BEFORE_DUE'))) continue;
        result.dueSoonNotified++;
        await this.notifications.notify([
          {
            userId: a.userId,
            title: 'Sắp đến hạn công việc',
            body: `Việc "${task.title}" đến hạn lúc ${fmt(task.dueAt)} (trong vòng ${hours} giờ).`,
          },
        ], 'telegram', { category: 'task_reminder', ref: { type: 'task', id: task.id }, mark: `due:${task.dueAt.toISOString()}`, expiresAt: task.dueAt });
      }
    }

    if (result.overdueNotified + result.dueSoonNotified > 0) {
      await this.audit.record({
        userId: null,
        channel: 'scheduler',
        action: 'task.deadline_scan',
        params: { ...result, hoursBefore: hours },
        ok: true,
      });
    }
    return result;
  }

  // true nếu đây là lần đầu ghi mốc nhắc này cho người nhận của việc (người ghi trước thắng, kể cả khi chạy song song).
  private async firstReminder(assigneeId: bigint, remindType: RemindType): Promise<boolean> {
    const { count } = await this.prisma.taskReminder.createMany({
      data: [{ assigneeId, remindType }],
      skipDuplicates: true,
    });
    return count === 1;
  }
}
