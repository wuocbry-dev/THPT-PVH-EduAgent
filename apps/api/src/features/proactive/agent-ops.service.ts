import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ALERT_KIND_NAMES, isDiagnosableAlert, type AlertKind, type SystemAlertDto } from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { defang } from '../../common/utils/defang.js';
import type { Env } from '../../config/env.validation.js';
import { sanitizeMultiline } from '../../common/utils/sanitize-error.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AGENT_QUEUE, JOB_OPS } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AgentBlockedException, AGENT_BLOCK_REASON_TEXT } from '../agent/agent-guard.service.js';
import { AgentService } from '../agent/agent.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { MonitoringAlertsService } from '../monitoring/monitoring-alerts.service.js';
import { UsersService } from '../users/users.service.js';
import { OpsAgentTools } from './ops-tools.js';
import { opsMessage, opsSystemPrompt } from './proactive-prompts.js';

const DIAGNOSIS_MAX = 2000;
const HOUR_SEC = 60 * 60;

export interface OpsResult {
  ok: boolean;
  skipped?: string;
  sent?: number;
}

// Bước 38 – Trợ lý AI trực hệ thống cho ADMIN.
// - Cảnh báo loại dịch vụ ngừng / lỗi tăng đột biến / job lỗi liên tiếp / sao lưu / kho sắp đầy vừa MỞ → xếp job `ops`.
// - Mỗi khoá cảnh báo chẩn đoán tối đa một lần mỗi giờ (cảnh báo đóng/mở liên tục không gọi Claude lặp lại).
// - Chạy thay mặt một ADMIN đang ACTIVE (ưu tiên người đã liên kết Telegram, tạo sớm nhất), chỉ với tool CHỈ ĐỌC (OpsAgentTools);
//   không tính vào lượt của người đó, chỉ tính vào hạn mức toàn trường và trần chi phí chạy tự động.
// - Agent không tự sửa gì: tin chẩn đoán chỉ kèm nút "Kiểm tra ngay" (đi qua checkNow, cần setting:manage).
// - Không chẩn đoán được (agent tắt, hết hạn mức, lỗi Claude): không gửi thêm tin, chỉ ghi audit `agent.ops` thất bại;
//   trang Lỗi và hàng đợi hiện "Chưa có chẩn đoán".
@Injectable()
export class AgentOpsService implements OnModuleInit {
  private readonly logger = new Logger(AgentOpsService.name);
  private readonly proactive: boolean;

  constructor(
    private readonly prisma: PrismaService,
    private readonly alerts: MonitoringAlertsService,
    private readonly agent: AgentService,
    private readonly tools: OpsAgentTools,
    private readonly users: UsersService,
    private readonly queue: QueueService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditLogService,
    config: ConfigService<Env, true>,
  ) {
    this.proactive = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
  }

  onModuleInit(): void {
    this.alerts.onOpened((alert, key) => this.onAlertOpened(alert, key));
  }

  async onAlertOpened(alert: SystemAlertDto, key: string): Promise<boolean> {
    if (!isDiagnosableAlert(alert.kind)) return false;
    const { count } = await this.limits.increment('agent-ops', key, HOUR_SEC);
    if (count > 1) {
      await this.record(null, alert, false, 'Đã chẩn đoán cảnh báo này trong giờ qua');
      return false;
    }
    if (!this.proactive || !(await this.queue.enqueue(AGENT_QUEUE, JOB_OPS, { alertId: alert.id }))) {
      // Không có worker hàng đợi agent (tắt chạy theo lịch, hoặc thiếu Redis): chạy thẳng ở nền.
      void this.diagnose(alert.id).catch((err) => this.logger.error(`Chẩn đoán cảnh báo lỗi: ${describeError(err)}`));
    }
    return true;
  }

  async diagnose(alertId: string): Promise<OpsResult> {
    const row = await this.alerts.find(BigInt(alertId));
    if (!row) return { ok: false, skipped: 'not_found' };
    const alert = { id: row.id.toString(), kind: row.kind as AlertKind, title: row.title };
    if (row.resolvedAt) return this.skip(null, alert, 'Cảnh báo đã đóng trước khi chẩn đoán');
    const actor = await this.pickAdmin();
    if (!actor) return this.skip(null, alert, 'Không có tài khoản quản trị đang hoạt động để chạy thay');

    let reply: string;
    try {
      const res = await this.agent.chat(
        { user: actor, channel: 'scheduler', source: 'ops' },
        opsMessage({ kind: row.kind, kindName: ALERT_KIND_NAMES[row.kind as AlertKind] ?? row.kind, title: row.title, detail: row.detail, openedAt: row.openedAt.toISOString() }),
        { tools: 'none', extraTools: this.tools.buildTools(actor), systemPrompt: opsSystemPrompt() },
      );
      reply = res.reply;
    } catch (err) {
      const reason = err instanceof AgentBlockedException ? AGENT_BLOCK_REASON_TEXT[err.reason] : 'Trợ lý AI không hoàn thành chẩn đoán';
      return this.skip(actor, alert, reason);
    }
    const diagnosis = defang(sanitizeMultiline(reply, DIAGNOSIS_MAX));
    if (!diagnosis) return this.skip(actor, alert, 'Trợ lý AI không trả lời');
    const saved = await this.alerts.saveDiagnosis(row.id, diagnosis);
    const delivery = await this.alerts.sendDiagnosis(saved, diagnosis);
    await this.record(actor, alert, true, undefined, { sent: delivery.sent, skipped: delivery.skipped ?? '' });
    return { ok: true, sent: delivery.sent, skipped: delivery.skipped };
  }

  // ADMIN ACTIVE: ưu tiên đã liên kết Telegram, rồi tạo sớm nhất. Quyền đọc lại từ CSDL (findAuthUserById).
  private async pickAdmin(): Promise<AuthUser | null> {
    const rows = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', roles: { some: { role: { code: 'ADMIN' } } } },
      select: { id: true, telegramChatId: true, createdAt: true },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
    });
    const pick = rows.find((r) => r.telegramChatId) ?? rows[0];
    return pick ? this.users.findAuthUserById(pick.id.toString()) : null;
  }

  private async skip(actor: AuthUser | null, alert: { id: string; kind: string }, reason: string): Promise<OpsResult> {
    await this.record(actor, alert, false, reason);
    return { ok: false, skipped: reason };
  }

  // Audit chỉ ghi loại cảnh báo, số tin đã gửi, lý do bỏ qua: không ghi nội dung chẩn đoán.
  private async record(actor: AuthUser | null, alert: { id: string; kind: string }, ok: boolean, error?: string, extra: Record<string, unknown> = {}) {
    await this.audit.record({
      userId: actor?.id ?? null,
      channel: 'scheduler',
      action: 'agent.ops',
      targetType: 'system_alert',
      targetId: alert.id,
      params: { kind: alert.kind, ...extra },
      ok,
      error,
    });
  }
}
