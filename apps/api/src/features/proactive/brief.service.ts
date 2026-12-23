import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BriefPreferenceDto, BriefPreviewDto } from '@pvh/shared';
import { z } from 'zod';
import { can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { sanitizeMultiline } from '../../common/utils/sanitize-error.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AGENT_QUEUE, briefSchedulerId, JOB_BRIEF } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { vnDay } from '../agent/agent-guard-rules.js';
import { AgentBlockedException, AGENT_BLOCK_REASON_TEXT } from '../agent/agent-guard.service.js';
import { AgentService } from '../agent/agent.service.js';
import { AnnouncementsService } from '../announcements/announcements.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { BackupService } from '../backup/backup.service.js';
import { BriefSourcesService } from '../brief-sources/brief-sources.service.js';
import { EventsService } from '../events/events.service.js';
import { MonitoringService } from '../monitoring/monitoring.service.js';
import { resolveDelivery, wantsEmail } from '../notifications/delivery.js';
import { EmailDispatchService } from '../notifications/email-dispatch.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { dailyCron, vnWeekday } from '../routines/routine-rules.js';
import { SettingsService } from '../settings/settings.service.js';
import { TimetableViewService } from '../timetable/timetable-view.service.js';
import { UsersService } from '../users/users.service.js';
import {
  briefCounts,
  briefEmailSummary,
  briefProfile,
  briefSkipReason,
  buildBrief,
  claudeSections,
  parseHolidays,
  renderBlocks,
  resolveBriefPref,
  scoreSections,
  type AdminFacts,
  type BriefFacts,
  type PrincipalFacts,
  type TeacherFacts,
} from './brief-rules.js';
import { briefMessage, briefSystemPrompt } from './proactive-prompts.js';
import { TASK_OPEN } from '../tasks/task-where.js';
import { clockValue } from '../../common/utils/clock.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DUE_SOON_MS = 48 * 60 * 60 * 1000;
const BRIEF_BODY_MAX = 3500;

export const briefPreferenceSchema = z.strictObject({
  enabled: z.boolean(),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ gửi phải có dạng HH:mm, ví dụ 06:30'),
  channel: z.enum(['auto', 'telegram', 'web', 'email']),
});
export type BriefPreferenceInput = z.infer<typeof briefPreferenceSchema>;

export interface BriefRunResult {
  sent: boolean;
  skipped?: string;
  usedClaude?: boolean;
  delivery?: 'telegram' | 'web';
}

// Bản tin sáng theo vai trò (bước 38).
// - Dữ liệu lấy từ service bằng đúng tài khoản người nhận (quyền tính lại mỗi lần): mục nào người đó không có quyền thì bỏ.
// - Phần liên quan điểm (hạn nhập điểm, đề nghị điều chỉnh) do module điểm cung cấp qua BriefSourcesService, KHÔNG đưa cho
//   Claude; Telegram chỉ ghi số lượng kèm "xem trên web".
// - Claude chỉ viết lại phần còn lại (không tool). Agent tắt, hết hạn mức, chạm trần chạy tự động hoặc lỗi → gửi bản gạch đầu dòng.
// - Chống gửi trùng: `agent_preferences.last_sent_on` cập nhật có điều kiện trước khi gửi. Không gửi Chủ nhật/ngày nghỉ cấu hình.
// - Audit `agent.brief` chỉ ghi số mục từng nhóm, kênh, có dùng Claude hay không.
@Injectable()
export class BriefService {
  // AGENT_PROACTIVE_ENABLED=false (e2e): không đăng ký lịch gửi.
  private readonly proactive: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly users: UsersService,
    private readonly queue: QueueService,
    private readonly agent: AgentService,
    private readonly notifications: NotificationsService,
    private readonly audit: AuditLogService,
    private readonly settings: SettingsService,
    private readonly sources: BriefSourcesService,
    private readonly timetable: TimetableViewService,
    private readonly announcements: AnnouncementsService,
    private readonly events: EventsService,
    private readonly monitoring: MonitoringService,
    private readonly backups: BackupService,
    private readonly email: EmailDispatchService,
    config: ConfigService<Env, true>,
  ) {
    this.proactive = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
  }

  private assertStaff(user: AuthUser): void {
    if (user.permissions.length === 0) throw new ForbiddenException('Bản tin sáng chỉ dành cho nhân sự nhà trường');
  }

  async preference(user: AuthUser): Promise<BriefPreferenceDto> {
    this.assertStaff(user);
    const [row, me] = await Promise.all([
      this.prisma.agentPreference.findUnique({ where: { userId_kind: { userId: BigInt(user.id), kind: 'BRIEF' } } }),
      this.prisma.user.findUnique({ where: { id: BigInt(user.id) }, select: { telegramChatId: true } }),
    ]);
    const profile = briefProfile(user.roles);
    const pref = resolveBriefPref(profile, row);
    return {
      profile,
      enabled: pref.enabled,
      isDefault: pref.isDefault,
      time: pref.time,
      channel: pref.channel,
      telegramLinked: !!me?.telegramChatId,
      lastSentOn: row?.lastSentOn ? row.lastSentOn.toISOString().slice(0, 10) : null,
    };
  }

  async setPreference(user: AuthUser, input: BriefPreferenceInput, ip?: string): Promise<BriefPreferenceDto> {
    this.assertStaff(user);
    if (!briefProfile(user.roles)) throw new BadRequestException('Vai trò của bạn chưa có bản tin sáng');
    await this.prisma.agentPreference.upsert({
      where: { userId_kind: { userId: BigInt(user.id), kind: 'BRIEF' } },
      create: { userId: BigInt(user.id), kind: 'BRIEF', enabled: input.enabled, sendTime: clockValue(input.time)!, channel: input.channel },
      update: { enabled: input.enabled, sendTime: clockValue(input.time)!, channel: input.channel },
    });
    await this.syncSchedule(user.id, input.enabled, input.time);
    await this.audit.record({ userId: user.id, channel: 'web', action: 'agent.brief_preference', params: { ...input }, ok: true, ip });
    return this.preference(user);
  }

  // Xem trước bản gạch đầu dòng (kênh web), không gọi Claude, không gửi.
  async preview(user: AuthUser, now = new Date()): Promise<BriefPreviewDto> {
    this.assertStaff(user);
    const profile = briefProfile(user.roles);
    if (!profile) return { profile: null, title: 'Bản tin sáng', sections: [], text: '' };
    const brief = buildBrief(await this.collect(user, profile, now), 'web');
    return { profile, title: brief.title, sections: brief.sections.map(({ key, title, items }) => ({ key, title, items })), text: brief.text };
  }

  // Job `brief` của một người, đúng giờ đã chọn. Kiểm lại mọi điều kiện lúc chạy.
  async run(userId: string, now = new Date()): Promise<BriefRunResult> {
    const user = await this.users.findAuthUserById(userId);
    if (!user) return this.drop(userId, 'Tài khoản không còn hoạt động');
    const profile = briefProfile(user.roles);
    if (!profile) return this.drop(userId, 'Vai trò không có bản tin sáng');
    const row = await this.prisma.agentPreference.findUnique({ where: { userId_kind: { userId: BigInt(user.id), kind: 'BRIEF' } } });
    const pref = resolveBriefPref(profile, row);
    if (!pref.enabled) return this.drop(userId, 'Đã tắt bản tin sáng');

    const day = vnDay(now);
    const holidays = parseHolidays(await this.settings.effective('agent.brief_holidays'));
    const skip = briefSkipReason({ day, weekday: vnWeekday(now), holidays, lastSentOn: row?.lastSentOn?.toISOString().slice(0, 10) ?? null });
    if (skip) return { sent: false, skipped: skip };
    if (!(await this.claim(user.id, day))) return { sent: false, skipped: 'already_sent' };

    const facts = await this.collect(user, profile, now);
    const linked = !!(await this.prisma.user.findUnique({ where: { id: BigInt(user.id) }, select: { telegramChatId: true } }))?.telegramChatId;
    const delivery = resolveDelivery(pref.channel, linked);
    const brief = buildBrief(facts, delivery);

    let body = brief.text;
    let usedClaude = false;
    let fallback: string | undefined;
    const forClaude = claudeSections(brief);
    if (forClaude.some((s) => s.count > 0)) {
      try {
        const res = await this.agent.chat({ user, channel: 'scheduler', source: 'brief' }, briefMessage(brief.title, forClaude), {
          tools: 'none',
          systemPrompt: briefSystemPrompt(user.fullName),
        });
        const text = sanitizeMultiline(res.reply, BRIEF_BODY_MAX);
        if (text) {
          const scores = scoreSections(brief);
          body = [`📋 ${brief.title}`, text, renderBlocks(scores)].filter(Boolean).join('\n\n');
          usedClaude = true;
        }
      } catch (err) {
        fallback = err instanceof AgentBlockedException ? AGENT_BLOCK_REASON_TEXT[err.reason] : 'Trợ lý AI không viết được bản tin';
      }
    }
    await this.notifications.notify([{ userId: user.id, title: brief.title, body }], delivery);
    // Bước 43: chọn kênh email → thêm một email chỉ có số lượng từng nhóm (không gửi đoạn Claude viết), hết hạn sau 12 giờ.
    const emailed = wantsEmail(pref.channel)
      ? (await this.email.queueEmails([
          {
            userId: user.id,
            category: 'brief',
            ref: { type: 'brief', id: user.id },
            mark: day,
            title: brief.title,
            body: briefEmailSummary(buildBrief(facts, 'telegram')),
            chosenEmail: true,
            expiresAt: new Date(now.getTime() + 12 * 3600_000),
          },
        ])) > 0
      : false;
    await this.audit.record({
      userId: user.id,
      channel: 'scheduler',
      action: 'agent.brief',
      params: { profile, counts: briefCounts(brief), delivery, claude: usedClaude, ...(fallback ? { fallback } : {}), ...(emailed ? { email: true } : {}) },
      ok: true,
    });
    return { sent: true, usedClaude, delivery };
  }

  // Người nhận đã bật bản tin (dùng để bỏ báo cáo ngày cũ cho họ).
  async enabledFor(userIds: bigint[]): Promise<Set<string>> {
    if (userIds.length === 0) return new Set();
    const [users, rows] = await Promise.all([
      this.prisma.user.findMany({ where: { id: { in: userIds } }, select: { id: true, roles: { select: { role: { select: { code: true } } } } } }),
      this.prisma.agentPreference.findMany({ where: { userId: { in: userIds }, kind: 'BRIEF' } }),
    ]);
    const on = new Set<string>();
    for (const u of users) {
      const profile = briefProfile(u.roles.map((r) => r.role.code as never));
      if (resolveBriefPref(profile, rows.find((r) => r.userId === u.id) ?? null).enabled) on.add(u.id.toString());
    }
    return on;
  }

  // Dựng lại lịch bản tin của mọi người đang bật (khi khởi động và 00:05 mỗi ngày), gỡ lịch của người không còn nhận.
  async reconcile(): Promise<{ scheduled: number; removed: number }> {
    if (!this.queue.enabled || !this.proactive) return { scheduled: 0, removed: 0 };
    const users = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', roles: { some: { role: { code: { in: ['PRINCIPAL', 'ADMIN', 'TEACHER'] } } } } },
      select: { id: true, roles: { select: { role: { select: { code: true } } } }, agentPreferences: { where: { kind: 'BRIEF' } } },
    });
    const wanted = new Map<string, string>();
    for (const u of users) {
      const pref = resolveBriefPref(briefProfile(u.roles.map((r) => r.role.code as never)), u.agentPreferences[0] ?? null);
      if (pref.enabled) wanted.set(u.id.toString(), pref.time);
    }
    let scheduled = 0;
    for (const [id, time] of wanted) if (await this.syncSchedule(id, true, time)) scheduled++;
    let removed = 0;
    for (const key of await this.queue.schedulerIds(AGENT_QUEUE)) {
      const m = /^brief-(\d+)$/.exec(key);
      if (m && !wanted.has(m[1])) {
        await this.queue.removeScheduler(AGENT_QUEUE, key);
        removed++;
      }
    }
    return { scheduled, removed };
  }

  // ───────────── Thu thập dữ liệu (đúng quyền người nhận) ─────────────

  async collect(user: AuthUser, profile: NonNullable<ReturnType<typeof briefProfile>>, now: Date): Promise<BriefFacts> {
    const day = vnDay(now);
    const start = new Date(`${day}T00:00:00+07:00`);
    const end = new Date(start.getTime() + DAY_MS);
    const [events, extra] = await Promise.all([
      this.events.mine(user, { from: start.toISOString(), to: end.toISOString() }),
      this.sources.collect(user, now),
    ]);
    const facts: BriefFacts = {
      profile,
      day,
      events: events.filter((e) => new Date(e.startAt) >= start && new Date(e.startAt) < end).map((e) => ({ title: e.title, startAt: e.startAt, location: e.location })),
    };
    if (profile === 'principal') facts.principal = await this.principalFacts(user, now, start, end, extra.pendingAdjustments, extra.upcomingOccasions);
    if (profile === 'teacher') facts.teacher = await this.teacherFacts(user, now, day, extra.scoreDeadlines);
    if (profile === 'admin') facts.admin = await this.adminFacts(user);
    return facts;
  }

  private async principalFacts(
    user: AuthUser,
    now: Date,
    start: Date,
    end: Date,
    pendingAdjustments: number | null,
    upcomingOccasions: PrincipalFacts['upcomingOccasions'],
  ): Promise<PrincipalFacts> {
    const [pendingReview, scheduled, overdueTasks, openAlerts] = await Promise.all([
      can(user, 'post:approve') ? this.prisma.post.count({ where: { status: 'PENDING_REVIEW' } }) : null,
      can(user, 'post:schedule')
        ? this.prisma.post.findMany({ where: { status: 'SCHEDULED', publishAt: { gte: start, lt: end } }, select: { title: true, publishAt: true }, orderBy: { publishAt: 'asc' } })
        : null,
      can(user, 'task:read:all') ? this.prisma.task.count({ where: { ...TASK_OPEN, dueAt: { lt: now } } }) : null,
      can(user, 'system:read') ? this.prisma.systemAlert.count({ where: { resolvedAt: null } }) : null,
    ]);
    return {
      pendingReview,
      scheduledToday: scheduled ? scheduled.map((p) => ({ title: p.title, at: (p.publishAt ?? start).toISOString() })) : null,
      overdueTasks,
      openAlerts,
      pendingAdjustments,
      upcomingOccasions,
    };
  }

  private async teacherFacts(user: AuthUser, now: Date, day: string, scoreDeadlines: TeacherFacts['scoreDeadlines']): Promise<TeacherFacts> {
    const [week, tasks, unread] = await Promise.all([
      this.timetable.mine(user, day).catch(() => null),
      this.prisma.taskAssignee.findMany({
        where: { userId: BigInt(user.id), removedAt: null, status: { not: 'DONE' }, task: { dueAt: { lt: new Date(now.getTime() + DUE_SOON_MS) } } },
        select: { task: { select: { title: true, dueAt: true } } },
        orderBy: { task: { dueAt: 'asc' } },
      }),
      this.announcements.unreadCount(user).catch(() => 0),
    ]);
    const today = week?.days.find((d) => d.date === day);
    return {
      periods: (today?.slots ?? []).map((s) => ({ period: s.period, className: s.className, subjectName: s.subjectName, roomName: s.roomName, fixedName: s.fixedName })),
      tasksOverdue: tasks.filter((t) => t.task.dueAt < now).map((t) => ({ title: t.task.title, dueAt: t.task.dueAt.toISOString() })),
      tasksDueSoon: tasks.filter((t) => t.task.dueAt >= now).map((t) => ({ title: t.task.title, dueAt: t.task.dueAt.toISOString() })),
      unreadAnnouncements: unread,
      scoreDeadlines,
    };
  }

  private async adminFacts(user: AuthUser): Promise<AdminFacts> {
    const [overview, backup] = await Promise.all([this.monitoring.overview(user), this.backups.overview(user)]);
    const last = backup.items[0];
    return {
      services: overview.services.map((s) => ({ name: s.name, status: s.status === 'DOWN' ? 'DOWN' : s.status === 'OFF' ? 'UNKNOWN' : 'UP' })),
      backup: {
        enabled: backup.enabled,
        lastStatus: last?.status ?? null,
        lastAt: last?.startedAt ?? null,
        lastSuccessAt: backup.lastSuccessAt,
        stale: backup.stale,
      },
      errors24h: overview.errorsByHour.reduce((sum, h) => sum + h.count, 0),
      blockedEntries: overview.blockedCount,
      failedLogins24h: overview.failedLogins24h,
    };
  }

  // ───────────── Nội bộ ─────────────

  // Giữ chỗ gửi của ngày: chỉ một tiến trình/lần chạy thắng (cập nhật có điều kiện).
  private async claim(userId: string, day: string): Promise<boolean> {
    const date = new Date(`${day}T00:00:00Z`);
    await this.prisma.agentPreference.upsert({
      where: { userId_kind: { userId: BigInt(userId), kind: 'BRIEF' } },
      create: { userId: BigInt(userId), kind: 'BRIEF' },
      update: {},
    });
    const { count } = await this.prisma.agentPreference.updateMany({
      where: { userId: BigInt(userId), kind: 'BRIEF', OR: [{ lastSentOn: null }, { lastSentOn: { lt: date } }] },
      data: { lastSentOn: date },
    });
    return count === 1;
  }

  private async syncSchedule(userId: string, enabled: boolean, time: string): Promise<boolean> {
    if (!this.proactive) return false;
    if (!enabled) {
      await this.queue.removeScheduler(AGENT_QUEUE, briefSchedulerId(userId));
      return false;
    }
    return this.queue.upsertCron(AGENT_QUEUE, briefSchedulerId(userId), dailyCron(time), JOB_BRIEF, { userId });
  }

  // Người không còn nhận bản tin: gỡ lịch để job không chạy nữa.
  private async drop(userId: string, reason: string): Promise<BriefRunResult> {
    await this.queue.removeScheduler(AGENT_QUEUE, briefSchedulerId(userId));
    return { sent: false, skipped: reason };
  }
}
