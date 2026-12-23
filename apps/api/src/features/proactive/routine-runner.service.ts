import { HttpException, HttpStatus, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ROUTINE_MAX_FAILURES, type DeliveryChannel, type RoutineRunResultDto } from '@pvh/shared';
import type { AuthUser } from '../../common/types/auth-user.js';
import { sanitizeMultiline } from '../../common/utils/sanitize-error.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AGENT_QUEUE, routineSchedulerId } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AgentBlockedException, AGENT_BLOCK_REASON_TEXT } from '../agent/agent-guard.service.js';
import { AgentService } from '../agent/agent.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { resolveDelivery } from '../notifications/delivery.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import { afterRun, type RunOutcome } from '../routines/routine-rules.js';
import { RoutinesService, WITH_WEEKDAYS, type RoutineRow } from '../routines/routines.service.js';
import { UsersService } from '../users/users.service.js';
import { routineMessage, routineSystemPrompt } from './proactive-prompts.js';

const RESULT_MAX = 3500;
// "Chạy thử ngay": mỗi người tối đa 5 lần/giờ (mỗi lần gọi Claude).
export const ROUTINE_TEST_RUNS_PER_HOUR = 5;

// Chạy tác vụ định kỳ (bước 38).
// - Chạy THAY MẶT chủ, quyền đọc lại từ CSDL tại lúc chạy (findAuthUserById): chủ bị đổi vai trò/mất quyền thì tác vụ vẫn chạy
//   nhưng tool chỉ thấy phần còn quyền. Tài khoản bị khoá → tác vụ tự tắt.
// - Chỉ tool đọc (`tools: 'readonly'`, danh sách viết tay ở readonly-tools.ts): không tạo/sửa dữ liệu, không đề xuất thao tác nhạy cảm.
// - Bị chặn trước khi gọi Claude (agent tắt, hết hạn mức, chạm trần chạy tự động): bỏ qua lượt này, không tính là lỗi.
// - Lỗi 3 lần liên tiếp → tự tắt và báo chủ. Audit không ghi câu lệnh hay kết quả.
@Injectable()
export class RoutineRunnerService {
  private readonly proactive: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly routines: RoutinesService,
    private readonly users: UsersService,
    private readonly agent: AgentService,
    private readonly notifications: NotificationsService,
    private readonly queue: QueueService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditLogService,
    config: ConfigService<Env, true>,
  ) {
    this.proactive = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
  }

  // POST /agent/routines/:id/run – chủ tác vụ chạy thử ngay (kể cả khi đang tạm dừng).
  async runNow(user: AuthUser, id: string): Promise<RoutineRunResultDto> {
    this.routines.assertStaff(user);
    const row = await this.routines.findOwned(user, id);
    const { count } = await this.limits.increment('routine-run', user.id, 3600);
    if (count > ROUTINE_TEST_RUNS_PER_HOUR) {
      throw new HttpException(`Mỗi giờ chỉ chạy thử được ${ROUTINE_TEST_RUNS_PER_HOUR} lần. Vui lòng thử lại sau.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    return this.execute(row, true);
  }

  // Job `routine` theo lịch.
  async run(routineId: string): Promise<RoutineRunResultDto> {
    const row = await this.prisma.agentRoutine.findUnique({ where: { id: BigInt(routineId) }, include: WITH_WEEKDAYS });
    if (!row || !row.enabled) {
      await this.queue.removeScheduler(AGENT_QUEUE, routineSchedulerId(routineId));
      return { ok: false, skipped: true, message: 'Tác vụ không còn hoặc đang tạm dừng' };
    }
    return this.execute(row, false);
  }

  private async execute(row: RoutineRow, manual: boolean): Promise<RoutineRunResultDto> {
    const owner = await this.users.findAuthUserById(row.ownerId.toString());
    if (!owner || owner.permissions.length === 0) {
      await this.disable(row, owner ? 'Tài khoản không còn là nhân sự' : 'Tài khoản đã bị khoá');
      await this.record(row, 'skipped', manual, 'Tài khoản không còn hoạt động');
      return { ok: false, skipped: true, message: 'Tài khoản của chủ tác vụ không còn hoạt động; tác vụ đã tắt.' };
    }

    let outcome: RunOutcome;
    let text = '';
    let reason: string | undefined;
    try {
      const ctx = { user: owner, channel: 'scheduler' as const, source: 'routine' as const };
      const res = await this.agent.chat(ctx, routineMessage(row.title, row.prompt), { tools: 'readonly', systemPrompt: routineSystemPrompt(ctx) });
      text = sanitizeMultiline(res.reply, RESULT_MAX);
      outcome = text ? 'ok' : 'error';
      if (!text) reason = 'Trợ lý AI không trả lời';
    } catch (err) {
      if (err instanceof AgentBlockedException) {
        outcome = 'skipped';
        reason = AGENT_BLOCK_REASON_TEXT[err.reason];
      } else {
        outcome = 'error';
        reason = 'Trợ lý AI không hoàn thành tác vụ';
      }
    }

    const next = afterRun(row.failCount, outcome);
    await this.prisma.agentRoutine.update({
      where: { id: row.id },
      data: {
        lastRunAt: new Date(),
        lastOk: outcome === 'skipped' ? row.lastOk : outcome === 'ok',
        failCount: next.failCount,
        ...(next.disable ? { enabled: false, disabledReason: `Tự tắt sau ${ROUTINE_MAX_FAILURES} lần lỗi liên tiếp` } : {}),
      },
    });

    const me = await this.prisma.user.findUnique({ where: { id: row.ownerId }, select: { telegramChatId: true } });
    const delivery = resolveDelivery(row.channel as DeliveryChannel, !!me?.telegramChatId);
    if (outcome === 'ok') {
      await this.notifications.notify([{ userId: row.ownerId, title: `Tác vụ tự động: ${row.title}`, body: text }], delivery);
    }
    if (next.disable) {
      await this.queue.removeScheduler(AGENT_QUEUE, routineSchedulerId(row.id.toString()));
      await this.notifications.notify(
        [
          {
            userId: row.ownerId,
            title: `Tác vụ tự động đã tắt: ${row.title}`,
            body: `Tác vụ "${row.title}" lỗi ${ROUTINE_MAX_FAILURES} lần liên tiếp nên đã tự tắt. Bạn có thể bật lại ở trang Tác vụ tự động.`,
          },
        ],
        delivery,
      );
    }
    await this.record(row, outcome, manual, reason, next.disable);
    if (outcome === 'ok') return { ok: true, skipped: false, message: 'Đã chạy xong, kết quả đã gửi cho bạn.' };
    if (outcome === 'skipped') return { ok: false, skipped: true, message: `Chưa chạy lượt này: ${reason}.` };
    return { ok: false, skipped: false, message: next.disable ? `Lỗi lần thứ ${ROUTINE_MAX_FAILURES}, tác vụ đã tự tắt.` : `${reason}.` };
  }

  // Dựng lại lịch của mọi tác vụ đang bật (khởi động, 00:05), gỡ lịch thừa.
  async reconcile(): Promise<{ scheduled: number; removed: number }> {
    if (!this.queue.enabled || !this.proactive) return { scheduled: 0, removed: 0 };
    const rows = await this.prisma.agentRoutine.findMany({ where: { enabled: true, owner: { status: 'ACTIVE' } }, include: WITH_WEEKDAYS });
    let scheduled = 0;
    for (const r of rows) if (await this.routines.schedule(r)) scheduled++;
    const wanted = new Set(rows.map((r) => routineSchedulerId(r.id.toString())));
    let removed = 0;
    for (const key of await this.queue.schedulerIds(AGENT_QUEUE)) {
      if (key.startsWith('routine-') && !wanted.has(key)) {
        await this.queue.removeScheduler(AGENT_QUEUE, key);
        removed++;
      }
    }
    return { scheduled, removed };
  }

  private async disable(row: RoutineRow, reason: string): Promise<void> {
    await this.prisma.agentRoutine.update({ where: { id: row.id }, data: { enabled: false, disabledReason: reason } });
    await this.queue.removeScheduler(AGENT_QUEUE, routineSchedulerId(row.id.toString()));
  }

  private async record(row: RoutineRow, outcome: RunOutcome, manual: boolean, reason?: string, disabled = false): Promise<void> {
    await this.audit.record({
      userId: row.ownerId.toString(),
      channel: 'scheduler',
      action: 'agent.routine_run',
      targetType: 'agent_routine',
      targetId: row.id.toString(),
      params: { outcome, manual, disabled },
      ok: outcome !== 'error',
      error: reason,
    });
  }
}
