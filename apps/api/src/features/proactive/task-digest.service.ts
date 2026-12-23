import { ForbiddenException, Injectable, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PORTAL_INFO, portalSections, portalsFor, TASK_REMIND_MESSAGE_MAX, type TaskDigestPreferenceDto } from '@pvh/shared';
import { z } from 'zod';
import { can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { defang } from '../../common/utils/defang.js';
import { sanitizeMultiline } from '../../common/utils/sanitize-error.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AGENT_QUEUE, JOB_TASK_DIGEST, SCHEDULER_TASK_DIGEST, TASK_DIGEST_CRON } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { vnDay } from '../agent/agent-guard-rules.js';
import { AgentService } from '../agent/agent.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { resolveDelivery, wantsEmail } from '../notifications/delivery.js';
import { EmailDispatchService } from '../notifications/email-dispatch.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { TasksService, type TaskFollowUp } from '../tasks/tasks.service.js';
import { TelegramBotService, type TelegramButton } from '../telegram/telegram-bot.service.js';
import { isPublicHttps } from '../telegram/telegram-review.service.js';
import { UsersService } from '../users/users.service.js';
import { vnDateTime } from './brief-rules.js';
import { followUpMessage, followUpSystemPrompt } from './proactive-prompts.js';
import { clockValue } from '../../common/utils/clock.js';

export const taskDigestPreferenceSchema = z.strictObject({
  enabled: z.boolean(),
  channel: z.enum(['auto', 'telegram', 'web', 'email']),
});
export type TaskDigestPreferenceInput = z.infer<typeof taskDigestPreferenceSchema>;

const TASKS_IN_DIGEST = 8;
const BUTTONS_MAX = 5;
const DEPARTMENTS_PER_TASK = 3;

// Câu của bản tin cho một việc: "Việc 'Nộp kế hoạch dạy học': 32/45 xong, tổ Văn còn 6 người, hạn 07:00 20/11."
// Chỉ số lượng và tên tổ (không tên người, không nội dung bài nộp).
export function digestLine(t: TaskFollowUp): string {
  const left = t.byDepartment
    .filter((d) => d.total > d.done)
    .slice(0, DEPARTMENTS_PER_TASK)
    .map((d) => `${d.name === 'Chưa thuộc tổ' ? 'chưa thuộc tổ' : `tổ ${d.name}`} còn ${d.total - d.done} người`);
  return `• Việc "${t.title}": ${t.done}/${t.total} xong${left.length ? `, ${left.join(', ')}` : ''}, hạn ${vnDateTime(t.dueAt)}${t.overdue ? ' (đã quá hạn)' : ''}.`;
}

// Bước 39 – đôn đốc việc giao nhiều người.
// - Bản tin tuần (07:00 thứ Hai) cho người có task:assign, mặc định bật, chỉ gửi khi người đó có việc giao từ 2 người trở
//   lên còn mở. Telegram kèm nút "Nhắc" cho từng việc (td:r:<id>); trên web là thông báo dẫn tới trang Giao việc.
// - Bấm "Nhắc": Claude (không tool) viết MỘT đoạn nhắc theo tên việc và hạn (≤ 300 ký tự, qua defang); không viết được
//   (agent tắt, hết hạn mức, lỗi) thì dùng câu nhắc mặc định. Gửi qua TasksService.remind (1 lần/ngày/việc), hệ thống
//   tự thêm "Chào <họ tên>," cho từng người.
@Injectable()
export class TaskDigestService implements OnModuleInit {
  private readonly proactive: boolean;
  private readonly webOrigin: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly tasks: TasksService,
    private readonly agent: AgentService,
    private readonly notifications: NotificationsService,
    private readonly telegram: TelegramBotService,
    private readonly queue: QueueService,
    private readonly audit: AuditLogService,
    private readonly email: EmailDispatchService,
    config: ConfigService<Env, true>,
  ) {
    this.proactive = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
    this.webOrigin = config.get('WEB_ORIGIN', { infer: true }).replace(/\/+$/, '');
  }

  onModuleInit(): void {
    this.telegram.setTaskRemindHandler((user, taskId) => this.remindWithAgent(user, taskId, 'telegram'));
  }

  // Lịch chung hằng tuần (một job cho mọi người); AGENT_PROACTIVE_ENABLED=false (e2e) thì không đặt lịch.
  async schedule(): Promise<void> {
    if (!this.proactive || !this.queue.enabled) return;
    await this.queue.upsertCron(AGENT_QUEUE, SCHEDULER_TASK_DIGEST, TASK_DIGEST_CRON, JOB_TASK_DIGEST, {});
  }

  async preference(user: AuthUser): Promise<TaskDigestPreferenceDto> {
    if (user.permissions.length === 0) throw new ForbiddenException('Bản tin việc chỉ dành cho nhân sự nhà trường');
    const [row, me] = await Promise.all([
      this.prisma.agentPreference.findUnique({ where: { userId_kind: { userId: BigInt(user.id), kind: 'TASK_DIGEST' } } }),
      this.prisma.user.findUnique({ where: { id: BigInt(user.id) }, select: { telegramChatId: true } }),
    ]);
    const available = can(user, 'task:assign');
    return {
      available,
      enabled: available && (row?.enabled ?? true),
      isDefault: row?.enabled == null,
      channel: (row?.channel as TaskDigestPreferenceDto['channel'] | undefined) ?? 'auto',
      telegramLinked: !!me?.telegramChatId,
      lastSentOn: row?.lastSentOn ? row.lastSentOn.toISOString().slice(0, 10) : null,
    };
  }

  async setPreference(user: AuthUser, input: TaskDigestPreferenceInput, ip?: string): Promise<TaskDigestPreferenceDto> {
    if (!can(user, 'task:assign')) throw new ForbiddenException('Bản tin việc dành cho người có quyền giao việc');
    await this.prisma.agentPreference.upsert({
      where: { userId_kind: { userId: BigInt(user.id), kind: 'TASK_DIGEST' } },
      create: { userId: BigInt(user.id), kind: 'TASK_DIGEST', enabled: input.enabled, channel: input.channel, sendTime: clockValue('07:00')! },
      update: { enabled: input.enabled, channel: input.channel },
    });
    await this.audit.record({ userId: user.id, channel: 'web', action: 'agent.task_digest_preference', params: { ...input }, ok: true, ip });
    return this.preference(user);
  }

  // Job hằng tuần: mọi người đang hoạt động có task:assign (quyền đọc lại từ CSDL), đã bật (mặc định bật).
  async runAll(now = new Date()): Promise<{ sent: number; skipped: number }> {
    const candidates = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', roles: { some: { role: { permissions: { some: { permission: { code: 'task:assign' } } } } } } },
      select: { id: true },
    });
    let sent = 0;
    let skipped = 0;
    for (const c of candidates) {
      const r = await this.run(c.id.toString(), now);
      if (r.sent) sent++;
      else skipped++;
    }
    return { sent, skipped };
  }

  async run(userId: string, now = new Date()): Promise<{ sent: boolean; skipped?: string; delivery?: 'telegram' | 'web' }> {
    const user = await this.users.findAuthUserById(userId);
    if (!user || !can(user, 'task:assign')) return { sent: false, skipped: 'Không có quyền giao việc' };
    const pref = await this.preference(user);
    if (!pref.enabled) return { sent: false, skipped: 'Đã tắt bản tin việc' };
    const items = await this.tasks.followUp(user, { multiOnly: true }, now);
    if (items.length === 0) return { sent: false, skipped: 'Không có việc nhiều người còn mở' };
    if (!(await this.claim(user.id, vnDay(now)))) return { sent: false, skipped: 'already_sent' };

    const shown = items.slice(0, TASKS_IN_DIGEST);
    const title = 'Bản tin việc đã giao trong tuần';
    const lines = [
      ...shown.map(digestLine),
      ...(items.length > shown.length ? [`… và ${items.length - shown.length} việc khác (xem trên web).`] : []),
    ];
    const me = await this.prisma.user.findUnique({ where: { id: BigInt(user.id) }, select: { telegramChatId: true } });
    const delivery = resolveDelivery(pref.channel, !!me?.telegramChatId);
    const page = this.portalTasksUrl(user);
    if (delivery === 'telegram' && me?.telegramChatId && this.telegram.enabled) {
      const remindable = shown.filter((t) => t.own && t.total > t.done && !t.remindedToday).slice(0, BUTTONS_MAX);
      const buttons: TelegramButton[] = remindable.map((t) => ({ text: `🔔 Nhắc: ${shorten(t.title, 40)}`, data: `td:r:${t.id}` }));
      if (page && isPublicHttps(page)) buttons.push({ text: 'Mở trang Giao việc', url: page });
      const ask = remindable.length ? '\n\nNhắc những người chưa xong? Bấm nút bên dưới (mỗi việc nhắc tối đa 1 lần/ngày).' : '';
      await this.telegram.sendWithButtons(me.telegramChatId, `📋 ${title}\n\n${defang(lines.join('\n'))}${ask}`, buttons);
    } else {
      await this.notifications.notify(
        [{ userId: user.id, title, body: `${lines.join('\n')}\n\nNhắc người chưa xong ở trang Giao việc (mỗi việc tối đa 1 lần/ngày).` }],
        'web',
      );
    }
    // Bước 43: chọn kênh email → thêm một email tóm tắt (số việc + các dòng đầu, cắt ≤ 200 ký tự) dẫn tới trang Giao việc.
    const emailed = wantsEmail(pref.channel)
      ? (await this.email.queueEmails([
          {
            userId: user.id,
            category: 'task_digest',
            ref: { type: 'task_digest', id: user.id },
            mark: vnDay(now),
            title,
            body: `${items.length} việc giao nhiều người còn mở. ${lines.join(' · ')}`,
            chosenEmail: true,
            expiresAt: new Date(now.getTime() + 24 * 3600_000),
          },
        ])) > 0
      : false;
    await this.audit.record({
      userId: user.id,
      channel: 'scheduler',
      action: 'agent.task_digest',
      params: { tasks: items.length, delivery, ...(emailed ? { email: true } : {}) },
      ok: true,
    });
    return { sent: true, delivery };
  }

  // Bấm "Nhắc" (Telegram): kiểm quyền và giới hạn trước, rồi mới gọi Claude viết lời nhắc.
  async remindWithAgent(user: AuthUser, taskId: string, channel: 'telegram' | 'web'): Promise<string> {
    const preview = await this.tasks.previewRemind(user, taskId);
    if (preview.pending === 0) return `Mọi người đã xong việc "${defang(preview.title)}".`;
    if (preview.remindedToday) return `Việc "${defang(preview.title)}" đã được nhắc trong hôm nay, có thể nhắc lại vào ngày mai.`;
    const task = (await this.tasks.followUp(user)).find((t) => t.id === taskId);
    let message: string | undefined;
    if (task) {
      try {
        const res = await this.agent.chat(
          { user, channel, source: 'followup' },
          followUpMessage({ title: task.title, dueAt: vnDateTime(task.dueAt), overdue: task.overdue }),
          { tools: 'none', systemPrompt: followUpSystemPrompt() },
        );
        message = sanitizeMultiline(res.reply, TASK_REMIND_MESSAGE_MAX).replace(/\s+/g, ' ').trim() || undefined;
      } catch {
        message = undefined; // dùng câu nhắc mặc định
      }
    }
    const r = await this.tasks.remind(user, taskId, { channel }, { message });
    return `🔔 Đã nhắc ${r.reminded} người chưa xong việc "${defang(preview.title)}"${message ? '' : ' (câu nhắc mặc định)'}.`;
  }

  // Giữ chỗ gửi của tuần: chỉ gửi một lần mỗi ngày chạy (job chạy mỗi thứ Hai).
  private async claim(userId: string, day: string): Promise<boolean> {
    const date = new Date(`${day}T00:00:00Z`);
    await this.prisma.agentPreference.upsert({
      where: { userId_kind: { userId: BigInt(userId), kind: 'TASK_DIGEST' } },
      create: { userId: BigInt(userId), kind: 'TASK_DIGEST', sendTime: clockValue('07:00')! },
      update: {},
    });
    const { count } = await this.prisma.agentPreference.updateMany({
      where: { userId: BigInt(userId), kind: 'TASK_DIGEST', OR: [{ lastSentOn: null }, { lastSentOn: { lt: date } }] },
      data: { lastSentOn: date },
    });
    return count === 1;
  }

  private portalTasksUrl(user: AuthUser): string | null {
    const portal = portalsFor(user.roles).find((p) => portalSections(p).includes('cong-viec'));
    return portal ? `${this.webOrigin}${PORTAL_INFO[portal].path}/cong-viec` : null;
  }
}

const shorten = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1)}…` : s);
