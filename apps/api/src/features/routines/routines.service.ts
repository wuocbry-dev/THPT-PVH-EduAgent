import { ConfigService } from '@nestjs/config';
import { ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException, type OnModuleInit } from '@nestjs/common';
import {
  ROUTINE_PROMPT_MAX,
  ROUTINE_TITLE_MAX,
  type AgentActionDto,
  type DeliveryChannel,
  type RoutineDto,
  type RoutineListDto,
} from '@pvh/shared';
import { z } from 'zod';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import { parseId } from '../../common/utils/parse-id.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AGENT_QUEUE, JOB_ROUTINE, routineSchedulerId } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { AgentActionsService } from '../agent-actions/agent-actions.service.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { describeSchedule, normalizeSchedule, routineCron, toScheduleDto } from './routine-rules.js';
import { clockValue } from '../../common/utils/clock.js';

// Dữ liệu một tác vụ định kỳ (tool create_routine gửi lên, lưu trong agent_actions.args cho tới khi xác nhận).
export const routineInputSchema = z.object({
  title: z.string().trim().min(3, 'Tên tác vụ quá ngắn').max(ROUTINE_TITLE_MAX),
  prompt: z.string().trim().min(5, 'Câu lệnh quá ngắn').max(ROUTINE_PROMPT_MAX),
  frequency: z.enum(['DAILY', 'WEEKLY']),
  weekdays: z.array(z.number().int().min(1).max(7)).max(7).default([]),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Giờ chạy phải có dạng HH:mm, ví dụ 16:00'),
  channel: z.enum(['auto', 'telegram', 'web']).default('auto'),
});
export type RoutineInput = z.infer<typeof routineInputSchema>;

export const WITH_WEEKDAYS = { weekdays: { select: { weekday: true } } } as const;
export type RoutineRow = Prisma.AgentRoutineGetPayload<{ include: typeof WITH_WEEKDAYS }>;

export function toRoutineDto(r: RoutineRow): RoutineDto {
  const schedule = toScheduleDto(r);
  return {
    id: r.id.toString(),
    title: r.title,
    prompt: r.prompt,
    schedule,
    scheduleText: describeSchedule(schedule),
    channel: r.channel as DeliveryChannel,
    enabled: r.enabled,
    lastRunAt: r.lastRunAt?.toISOString() ?? null,
    lastOk: r.lastOk,
    failCount: r.failCount,
    disabledReason: r.disabledReason,
    createdAt: r.createdAt.toISOString(),
  };
}

// Tác vụ định kỳ của nhân sự (bước 38, bảng agent_routines).
// - Chỉ tạo qua Trợ lý AI và xác nhận 2 bước (AgentActionsService, handler `create_routine`).
// - Mỗi người chỉ xem/sửa/xoá tác vụ của chính mình (người khác: 404); BGH/ADMIN chỉ thấy số lượng ở trang Giám sát AI.
// - Lịch chạy: mỗi tác vụ một lịch BullMQ `routine-<id>` (hàng đợi agent); phần chạy ở features/proactive.
// - Audit không bao giờ ghi câu lệnh của tác vụ.
@Injectable()
export class RoutinesService implements OnModuleInit {
  // AGENT_PROACTIVE_ENABLED=false (e2e): không đăng ký lịch chạy.
  private readonly proactive: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly actions: AgentActionsService,
    private readonly audit: AuditLogService,
    private readonly settings: SettingsService,
    config: ConfigService<Env, true>,
  ) {
    this.proactive = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
  }

  onModuleInit(): void {
    this.actions.registerHandler('create_routine', {
      execute: async (user, payload, meta) => {
        const routine = await this.create(user, routineInputSchema.parse(payload), meta.channel, meta.ip);
        return { message: `Đã tạo tác vụ "${routine.title}": ${routine.scheduleText}.` };
      },
    });
  }

  // Nhân sự = có ít nhất một quyền (học sinh không có quyền nào). Không kiểm tra theo tên vai trò.
  assertStaff(user: AuthUser): void {
    if (user.permissions.length === 0) throw new ForbiddenException('Chỉ nhân sự nhà trường dùng được tác vụ tự động');
  }

  async limit(): Promise<number> {
    return Number(await this.settings.effective('agent.routines_per_user'));
  }

  // Tool create_routine: kiểm tra trước (quyền, lịch, hạn mức số tác vụ) rồi chỉ tạo yêu cầu chờ xác nhận.
  async propose(user: AuthUser, raw: unknown, channel: AuditChannel): Promise<AgentActionDto & { duplicate?: boolean }> {
    this.assertStaff(user);
    const input = routineInputSchema.parse(raw);
    const checked = normalizeSchedule(input);
    if (!checked.ok) throw new HttpException(checked.error, HttpStatus.BAD_REQUEST);
    await this.assertUnderLimit(user);
    const scheduleText = describeSchedule(checked.schedule);
    const payload = { ...input, ...checked.schedule };
    return this.actions.proposeCustom(
      user,
      'create_routine',
      {
        description: [
          `Tạo tác vụ tự động "${input.title}"`,
          `• Lịch: ${scheduleText}`,
          `• Việc: ${input.prompt}`,
          '• Tác vụ chỉ xem và tổng hợp, không tạo hay sửa dữ liệu; kết quả gửi riêng cho bạn.',
        ].join('\n'),
        payload,
        auditParams: { frequency: checked.schedule.frequency, weekdays: checked.schedule.weekdays, time: checked.schedule.time },
      },
      channel,
    );
  }

  // Chạy khi người dùng bấm Xác nhận: kiểm tra lại mọi điều kiện (quyền, hạn mức) vì có thể đã đổi trong 10 phút chờ.
  async create(user: AuthUser, input: RoutineInput, channel: AuditChannel, ip?: string): Promise<RoutineDto> {
    this.assertStaff(user);
    const checked = normalizeSchedule(input);
    if (!checked.ok) throw new HttpException(checked.error, HttpStatus.BAD_REQUEST);
    await this.assertUnderLimit(user);
    const row = await this.prisma.agentRoutine.create({
      data: {
        ownerId: BigInt(user.id),
        title: input.title,
        prompt: input.prompt,
        frequency: checked.schedule.frequency,
        weekdays: { create: checked.schedule.weekdays.map((weekday) => ({ weekday })) },
        runTime: clockValue(checked.schedule.time)!,
        channel: input.channel,
      },
      include: WITH_WEEKDAYS,
    });
    await this.schedule(row);
    await this.audit.record({
      userId: user.id,
      channel,
      action: 'routine.create',
      targetType: 'agent_routine',
      targetId: row.id.toString(),
      params: { frequency: row.frequency, weekdays: checked.schedule.weekdays, time: checked.schedule.time },
      ok: true,
      ip,
    });
    return toRoutineDto(row);
  }

  async list(user: AuthUser): Promise<RoutineListDto> {
    this.assertStaff(user);
    const rows = await this.prisma.agentRoutine.findMany({ where: { ownerId: BigInt(user.id) }, include: WITH_WEEKDAYS, orderBy: { id: 'asc' } });
    return { items: rows.map(toRoutineDto), limit: await this.limit() };
  }

  async setEnabled(user: AuthUser, id: string, enabled: boolean, ip?: string): Promise<RoutineDto> {
    this.assertStaff(user);
    const row = await this.findOwned(user, id);
    const updated = await this.prisma.agentRoutine.update({
      where: { id: row.id },
      // Bật lại sau khi tự tắt: bắt đầu chuỗi lỗi mới.
      data: enabled ? { enabled: true, failCount: 0, disabledReason: null } : { enabled: false },
      include: WITH_WEEKDAYS,
    });
    if (enabled) await this.schedule(updated);
    else await this.queue.removeScheduler(AGENT_QUEUE, routineSchedulerId(row.id.toString()));
    await this.audit.record({
      userId: user.id,
      channel: 'web',
      action: enabled ? 'routine.resume' : 'routine.pause',
      targetType: 'agent_routine',
      targetId: row.id.toString(),
      ok: true,
      ip,
    });
    return toRoutineDto(updated);
  }

  async remove(user: AuthUser, id: string, ip?: string): Promise<void> {
    this.assertStaff(user);
    const row = await this.findOwned(user, id);
    await this.prisma.agentRoutine.delete({ where: { id: row.id } });
    await this.queue.removeScheduler(AGENT_QUEUE, routineSchedulerId(row.id.toString()));
    await this.audit.record({ userId: user.id, channel: 'web', action: 'routine.delete', targetType: 'agent_routine', targetId: row.id.toString(), ok: true, ip });
  }

  // Chủ sở hữu (hoặc 404 cho người khác, không lộ tác vụ tồn tại).
  async findOwned(user: AuthUser, id: string): Promise<RoutineRow> {
    const row = await this.prisma.agentRoutine.findUnique({ where: { id: parseId(id) }, include: WITH_WEEKDAYS });
    if (!row || row.ownerId.toString() !== user.id) throw new NotFoundException('Không tìm thấy tác vụ');
    return row;
  }

  async schedule(row: RoutineRow): Promise<boolean> {
    if (!row.enabled || !this.proactive) return false;
    return this.queue.upsertCron(AGENT_QUEUE, routineSchedulerId(row.id.toString()), routineCron(toScheduleDto(row)), JOB_ROUTINE, {
      routineId: row.id.toString(),
    });
  }

  private async assertUnderLimit(user: AuthUser): Promise<void> {
    const [count, max] = await Promise.all([this.prisma.agentRoutine.count({ where: { ownerId: BigInt(user.id) } }), this.limit()]);
    if (count >= max) {
      throw new HttpException(
        max === 0 ? 'Nhà trường chưa cho đặt tác vụ tự động mới.' : `Bạn đã có ${count}/${max} tác vụ tự động. Hãy xoá bớt ở trang Tác vụ tự động rồi tạo lại.`,
        HttpStatus.CONFLICT,
      );
    }
  }
}
