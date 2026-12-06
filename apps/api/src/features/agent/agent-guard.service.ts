import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import {
  AGENT_DENIED_ALERT,
  AGENT_INJECTION_ALERT,
  AGENT_STATS_MAX_DAYS,
  AGENT_USER_GROUPS,
  agentSourceGroup,
  PROACTIVE_RUN_SOURCES,
  type AgentRunSource,
  type AgentUserGroup,
} from '@pvh/shared';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { AgentContext } from './agent-tool.js';
import { fromMicroUsd, injectionSignals, toMicroUsd, vnDay } from './agent-guard-rules.js';

const DAY_WINDOW_SEC = 26 * 60 * 60; // khoá theo ngày Việt Nam, giữ dư vài giờ rồi tự hết
const HOUR_SEC = 60 * 60;
// Bộ đếm lượt bị chặn theo ngày giữ đủ lâu cho trang Giám sát AI (tối đa AGENT_STATS_MAX_DAYS ngày).
const BLOCKED_WINDOW_SEC = (AGENT_STATS_MAX_DAYS + 2) * 24 * HOUR_SEC;

export type AgentGuardEvent =
  | { kind: 'quota'; scope: 'user' | 'total' | 'cost' | 'student_cost' | 'public_cost' | 'library_scout_cost'; userId: string; day: string; value: number; limit: number }
  | { kind: 'abuse'; reason: 'burst' | 'denied' | 'injection'; userId: string; count: number; windowSec: number };

export interface ChatTicket {
  day: string;
  flagged: boolean;
  chars: number;
  source: AgentRunSource;
}

// Bước 38: lý do một lượt bị chặn trước khi gọi Claude. Bản tin sáng dựa vào đây để gửi bản gạch đầu dòng,
// chẩn đoán và tác vụ định kỳ bỏ qua lượt đó và ghi lý do vào audit. Bước 41: thêm lý do của học sinh và khách.
export type AgentBlockReason =
  | 'disabled'
  | 'cost'
  | 'total'
  | 'user'
  | 'proactive_cost'
  | 'students_off'
  | 'student_user'
  | 'student_cost'
  | 'public_off'
  | 'public_ip'
  | 'public_cost'
  | 'library_off'
  | 'library_cost';
export const AGENT_BLOCK_REASON_TEXT: Record<AgentBlockReason, string> = {
  disabled: 'Trợ lý AI đang tạm dừng',
  cost: 'Hết ngân sách Claude của hôm nay',
  total: 'Hết số lệnh của toàn trường hôm nay',
  user: 'Hết số lệnh của người dùng hôm nay',
  proactive_cost: 'Chạm trần chi phí chạy tự động hôm nay',
  students_off: 'Trợ lý học tập đang tắt',
  student_user: 'Học sinh hết số câu hỏi hôm nay',
  student_cost: 'Chạm trần chi phí của học sinh hôm nay',
  public_off: 'Hỏi đáp trên website đang tắt',
  public_ip: 'Một địa chỉ IP hỏi quá nhiều',
  public_cost: 'Chạm trần chi phí hỏi đáp trên website hôm nay',
  library_off: 'Trợ lý tìm tài liệu đang tắt',
  library_cost: 'Chạm trần chi phí của trợ lý tìm tài liệu hôm nay',
};

export class AgentBlockedException extends HttpException {
  constructor(
    readonly reason: AgentBlockReason,
    message: string,
    status: HttpStatus,
  ) {
    super(message, status);
  }
}

// Chạy tự động (không phải người dùng nhắn): tính vào trần chi phí riêng `agent.proactive_daily_cost_usd`.
export const isProactive = (source: AgentRunSource) => PROACTIVE_RUN_SOURCES.includes(source);
// Bản tin sáng và trực hệ thống không trừ lượt của từng người; tác vụ định kỳ do chủ đặt nên tính vào lượt của chủ.
// Bước 41: nháp câu hỏi trắc nghiệm do giáo viên bấm nên tính vào lượt của giáo viên.
const countsForUser = (source: AgentRunSource) => source === 'chat' || source === 'routine' || source === 'quiz_draft' || source === 'social_draft';

// Bộ đếm chi phí theo nhóm: học sinh và khách có trần riêng, tách khỏi ngân sách của nhân sự (`agent.daily_cost_usd`).
const COST_COUNTER: Record<AgentUserGroup, string> = {
  staff: 'agent-cost',
  student: 'agent-cost-study',
  public: 'agent-cost-public',
  library: 'agent-cost-library',
};
type NumberKey =
  | 'agent.daily_per_user'
  | 'agent.daily_total'
  | 'agent.daily_cost_usd'
  | 'agent.hourly_alert'
  | 'agent.proactive_daily_cost_usd'
  | 'agent.student_daily_per_user'
  | 'agent.student_daily_cost_usd'
  | 'agent.public_hourly_per_ip'
  | 'agent.public_daily_cost_usd'
  | 'agent.library_scout_daily_cost_usd';
const COST_LIMIT: Record<AgentUserGroup, NumberKey> = {
  staff: 'agent.daily_cost_usd',
  student: 'agent.student_daily_cost_usd',
  public: 'agent.public_daily_cost_usd',
  library: 'agent.library_scout_daily_cost_usd',
};

// Khách bị chặn (tắt, quá giới hạn, hết trần) luôn được chỉ đường liên hệ trực tiếp (web hiện kèm nút tới form Liên hệ).
const PUBLIC_CONTACT = ' Vui lòng liên hệ nhà trường qua trang Liên hệ.';

// Một lần vượt ngưỡng chỉ báo đúng một lần trong cửa sổ đếm.
const crosses = (count: number, threshold: number) => threshold > 0 && count === threshold;

// Bộ gác của AI Agent (bước 27), chạy trước và sau mỗi lượt chat (web và Telegram):
// - công tắc khẩn cấp trong system_settings (agent.enabled, agent.sensitive_tools), có hiệu lực ngay;
// - hạn mức theo ngày Việt Nam: số lệnh mỗi người, toàn hệ thống, chi phí Claude (RateLimitService);
// - đếm dấu hiệu lạm dụng (ra lệnh dồn dập, bị từ chối vì thiếu quyền, tin nghi tiêm lệnh): chỉ đánh dấu và đếm, không chặn.
// Bước 41: học sinh (nguồn `study`) và khách trên website (`public`) có công tắc, hạn mức, trần chi phí riêng; lượt bị chặn
// được đếm theo nhóm (không ghi nhật ký từng lượt để khách spam không làm đầy audit_logs).
// Sự kiện (vượt hạn mức, lạm dụng) phát cho listener; trung tâm giám sát (features/monitoring) mở cảnh báo cho ADMIN.
// Nhật ký `agent.chat` chỉ có số liệu (độ dài, số lượt, chi phí, cờ nghi vấn), không bao giờ có nội dung lệnh hay câu trả lời.
@Injectable()
export class AgentGuardService {
  private readonly logger = new Logger(AgentGuardService.name);
  private readonly listeners: ((event: AgentGuardEvent) => Promise<unknown>)[] = [];

  constructor(
    private readonly settings: SettingsService,
    private readonly limits: RateLimitService,
    private readonly audit: AuditLogService,
  ) {}

  onEvent(listener: (event: AgentGuardEvent) => Promise<unknown>): void {
    this.listeners.push(listener);
  }

  async agentEnabled(): Promise<boolean> {
    return (await this.settings.effective('agent.enabled')) === 'true';
  }

  async sensitiveToolsEnabled(): Promise<boolean> {
    return (await this.settings.effective('agent.sensitive_tools')) === 'true';
  }

  async studentsEnabled(): Promise<boolean> {
    return (await this.agentEnabled()) && (await this.settings.effective('agent.students_enabled')) === 'true';
  }

  async publicEnabled(): Promise<boolean> {
    return (await this.agentEnabled()) && (await this.settings.effective('agent.public_enabled')) === 'true';
  }

  // Ném lỗi tiếng Việt (423 công tắc tắt, 429 hết hạn mức) trước khi gọi Claude; đếm lệnh và dấu hiệu lạm dụng.
  async beforeChat(ctx: AgentContext, message: string, now = new Date()): Promise<ChatTicket> {
    const source = ctx.source ?? 'chat';
    const group = agentSourceGroup(source);
    const day = vnDay(now);
    try {
      if (!(await this.agentEnabled())) {
        throw new AgentBlockedException(
          'disabled',
          group === 'public' ? `Ô hỏi đáp đang tạm ngưng.${PUBLIC_CONTACT}` : 'Trợ lý AI đang tạm dừng theo quyết định của quản trị hệ thống. Vui lòng thử lại sau.',
          HttpStatus.LOCKED,
        );
      }
      if (group === 'student') return await this.beforeStudent(ctx, message, day);
      if (group === 'public') return await this.beforePublic(ctx, message, day);
      if (group === 'library') return await this.beforeLibrary(day);
      return await this.beforeStaff(ctx, message, day, source);
    } catch (err) {
      if (err instanceof AgentBlockedException) await this.recordBlocked(group, now);
      throw err;
    }
  }

  private async beforeStaff(ctx: AgentContext, message: string, day: string, source: AgentRunSource): Promise<ChatTicket> {
    const userId = ctx.user.id;
    const [perUser, total, costUsd, hourlyAlert] = await Promise.all([
      this.number('agent.daily_per_user'),
      this.number('agent.daily_total'),
      this.number('agent.daily_cost_usd'),
      this.number('agent.hourly_alert'),
    ]);

    const cost = (await this.limits.peek('agent-cost', day)).count;
    if (cost >= toMicroUsd(costUsd)) {
      this.emit({ kind: 'quota', scope: 'cost', userId, day, value: fromMicroUsd(cost), limit: costUsd });
      throw this.quotaError('cost', 'Trợ lý AI đã dùng hết ngân sách của hôm nay. Vui lòng thử lại vào ngày mai.');
    }
    // Bước 38: phần chạy tự động có trần riêng để không ăn hết ngân sách chung (nhân sự vẫn trò chuyện được).
    if (isProactive(source)) {
      const auto = (await this.limits.peek('agent-cost-auto', day)).count;
      if (auto >= toMicroUsd(await this.number('agent.proactive_daily_cost_usd'))) {
        throw this.quotaError('proactive_cost', 'Phần chạy tự động của Trợ lý AI đã chạm trần chi phí của hôm nay.');
      }
    }
    const used = (await this.limits.peek('agent-day', day)).count;
    if (used >= total) {
      this.emit({ kind: 'quota', scope: 'total', userId, day, value: used, limit: total });
      throw this.quotaError('total', 'Trợ lý AI đã nhận đủ số lệnh của hôm nay cho toàn trường. Vui lòng thử lại vào ngày mai.');
    }
    const perPerson = countsForUser(source);
    if (perPerson) {
      const mine = (await this.limits.peek('agent-day-user', `${day}:${userId}`)).count;
      if (mine >= perUser) {
        this.emit({ kind: 'quota', scope: 'user', userId, day, value: mine, limit: perUser });
        throw this.quotaError('user', `Bạn đã dùng hết ${perUser} lệnh Trợ lý AI của hôm nay. Vui lòng thử lại vào ngày mai.`);
      }
    }

    await this.limits.increment('agent-day', day, DAY_WINDOW_SEC);
    if (perPerson) {
      await this.limits.increment('agent-day-user', `${day}:${userId}`, DAY_WINDOW_SEC);
      await this.countBurst(userId, hourlyAlert);
    }

    // Tin của người dùng và tên tệp đính kèm (chú thích ảnh Telegram là tin nhắn): chỉ đánh dấu, không chặn.
    // Bản tin và chẩn đoán do hệ thống tự dựng (dữ liệu nằm trong khối đánh dấu) nên không đếm vào người dùng.
    const flagged = perPerson && (await this.flagInjection(userId, day, [message, ...(ctx.attachments ?? []).map((a) => a.name)].join('\n')));
    return { day, flagged, chars: message.length, source };
  }

  // Học sinh hỏi bài: công tắc riêng, số câu mỗi em/ngày, trần chi phí riêng. Không tính vào lệnh của nhân sự.
  private async beforeStudent(ctx: AgentContext, message: string, day: string): Promise<ChatTicket> {
    const userId = ctx.user.id;
    if ((await this.settings.effective('agent.students_enabled')) !== 'true') {
      throw new AgentBlockedException('students_off', 'Trợ lý học tập đang tắt. Em hỏi thầy cô hoặc thử lại sau nhé.', HttpStatus.LOCKED);
    }
    const [perStudent, costUsd, hourlyAlert] = await Promise.all([
      this.number('agent.student_daily_per_user'),
      this.number('agent.student_daily_cost_usd'),
      this.number('agent.hourly_alert'),
    ]);
    const cost = (await this.limits.peek(COST_COUNTER.student, day)).count;
    if (cost >= toMicroUsd(costUsd)) {
      this.emit({ kind: 'quota', scope: 'student_cost', userId, day, value: fromMicroUsd(cost), limit: costUsd });
      throw this.quotaError('student_cost', 'Trợ lý học tập đã dùng hết lượt của cả trường hôm nay. Em thử lại vào ngày mai nhé.');
    }
    const mine = (await this.limits.peek('agent-study-user', `${day}:${userId}`)).count;
    if (mine >= perStudent) {
      throw this.quotaError('student_user', `Em đã hỏi đủ ${perStudent} câu của hôm nay. Mai em hỏi tiếp nhé.`);
    }
    await this.limits.increment('agent-study-user', `${day}:${userId}`, DAY_WINDOW_SEC);
    await this.countBurst(userId, hourlyAlert);
    const flagged = await this.flagInjection(userId, day, message);
    return { day, flagged, chars: message.length, source: 'study' };
  }

  // Khách trên website: công tắc riêng, số câu mỗi IP/giờ, trần chi phí riêng. Không có tài khoản nên không báo lạm dụng
  // theo người; tin nghi tiêm lệnh chỉ đánh dấu.
  private async beforePublic(ctx: AgentContext, message: string, day: string): Promise<ChatTicket> {
    if ((await this.settings.effective('agent.public_enabled')) !== 'true') {
      throw new AgentBlockedException('public_off', `Ô hỏi đáp đang tạm ngưng.${PUBLIC_CONTACT}`, HttpStatus.LOCKED);
    }
    const [perIp, costUsd] = await Promise.all([this.number('agent.public_hourly_per_ip'), this.number('agent.public_daily_cost_usd')]);
    const cost = (await this.limits.peek(COST_COUNTER.public, day)).count;
    if (cost >= toMicroUsd(costUsd)) {
      this.emit({ kind: 'quota', scope: 'public_cost', userId: '', day, value: fromMicroUsd(cost), limit: costUsd });
      throw this.quotaError('public_cost', `Ô hỏi đáp tạm ngưng đến hết hôm nay.${PUBLIC_CONTACT}`);
    }
    const ip = ctx.ip ?? 'unknown';
    const { count } = await this.limits.increment('agent-public-ip', ip, HOUR_SEC);
    if (count > perIp) throw this.quotaError('public_ip', `Bạn đã hỏi nhiều câu trong một giờ nên ô hỏi đáp tạm ngưng, thử lại sau ít phút.${PUBLIC_CONTACT}`);
    const flagged = injectionSignals(message) > 0;
    return { day, flagged, chars: message.length, source: 'public' };
  }

  // Bước 44: trợ lý tìm tài liệu (tác nhân hệ thống, không vai trò): công tắc riêng + trần chi phí riêng, không trừ lệnh hay
  // ngân sách của nhân sự/học sinh/khách.
  private async beforeLibrary(day: string): Promise<ChatTicket> {
    if ((await this.settings.effective('library.scout_enabled')) !== 'true') {
      throw new AgentBlockedException('library_off', 'Trợ lý tìm tài liệu đang tắt.', HttpStatus.LOCKED);
    }
    const costUsd = await this.number('agent.library_scout_daily_cost_usd');
    const cost = (await this.limits.peek(COST_COUNTER.library, day)).count;
    if (cost >= toMicroUsd(costUsd)) {
      this.emit({ kind: 'quota', scope: 'library_scout_cost', userId: '', day, value: fromMicroUsd(cost), limit: costUsd });
      throw this.quotaError('library_cost', 'Trợ lý tìm tài liệu đã chạm trần chi phí của hôm nay.');
    }
    return { day, flagged: false, chars: 0, source: 'library_scout' };
  }

  private async countBurst(userId: string, hourlyAlert: number): Promise<void> {
    const hour = await this.limits.increment('agent-hour-user', userId, HOUR_SEC);
    if (crosses(hour.count, hourlyAlert)) this.emit({ kind: 'abuse', reason: 'burst', userId, count: hour.count, windowSec: HOUR_SEC });
  }

  private async flagInjection(userId: string, day: string, text: string): Promise<boolean> {
    if (injectionSignals(text) === 0) return false;
    const { count } = await this.limits.increment('agent-injection', `${day}:${userId}`, DAY_WINDOW_SEC);
    if (crosses(count, AGENT_INJECTION_ALERT)) this.emit({ kind: 'abuse', reason: 'injection', userId, count, windowSec: 24 * HOUR_SEC });
    return true;
  }

  // Một lượt bị chặn trước khi gọi Claude (cả lý do ngoài bộ gác, vd. học sinh đang làm trắc nghiệm dở).
  async recordBlocked(group: AgentUserGroup, now = new Date()): Promise<void> {
    await this.limits.increment('agent-blocked', `${vnDay(now)}:${group}`, BLOCKED_WINDOW_SEC).catch(() => undefined);
  }

  // Sau lượt chat: cộng chi phí Claude và ghi nhật ký số liệu (không có nội dung). Trả id dòng audit (mã lượt, bước 42).
  // Bước 42: lượt bị dừng ghi stopped + costEstimated (chi phí ước tính vẫn cộng vào hạn mức); tên các tool đã gọi.
  async afterChat(
    ctx: AgentContext,
    ticket: ChatTicket,
    result: { ok: boolean; costUsd?: number; numTurns?: number; stopped?: boolean; costEstimated?: boolean; subtype?: string },
  ): Promise<string | null> {
    if (result.costUsd && result.costUsd > 0) {
      const micro = toMicroUsd(result.costUsd);
      await this.limits.increment(COST_COUNTER[agentSourceGroup(ticket.source)], ticket.day, DAY_WINDOW_SEC, micro);
      if (isProactive(ticket.source)) await this.limits.increment('agent-cost-auto', ticket.day, DAY_WINDOW_SEC, micro);
    }
    return this.audit.recordWithId({
      // Khách trên website không có tài khoản (id rỗng) → userId null.
      userId: ctx.user.id || null,
      channel: ctx.channel,
      action: 'agent.chat',
      params: {
        chars: ticket.chars,
        turns: result.numTurns ?? 0,
        costUsd: result.costUsd ?? 0,
        flagged: ticket.flagged,
        source: ticket.source,
        ...(result.stopped ? { stopped: true } : {}),
        ...(result.costEstimated ? { costEstimated: true } : {}),
        // Bước 46: lượt lỗi ghi loại lỗi của SDK (error_max_budget_usd, error_max_turns…) cùng chi phí thật.
        ...(result.subtype ? { subtype: result.subtype } : {}),
        ...(ctx.page ? { page: ctx.page.kind } : {}),
        tools: [...new Set(ctx.toolsUsed ?? [])],
        // Bước 47: số tool được đưa (sau khi lọc theo quyền), không có tên.
        ...(ctx.toolsOffered !== undefined ? { toolsOffered: ctx.toolsOffered } : {}),
      },
      ok: result.ok,
      error: result.ok ? undefined : 'Trợ lý AI không hoàn thành yêu cầu',
    });
  }

  // Tool bị từ chối vì thiếu quyền (gọi từ withAudit): nhiều lần trong 1 giờ thì báo ADMIN.
  async toolDenied(ctx: AgentContext): Promise<void> {
    if (!ctx.user.id) return;
    try {
      const { count } = await this.limits.increment('agent-denied', ctx.user.id, HOUR_SEC);
      if (crosses(count, AGENT_DENIED_ALERT)) this.emit({ kind: 'abuse', reason: 'denied', userId: ctx.user.id, count, windowSec: HOUR_SEC });
    } catch (err) {
      this.logger.warn(`Không đếm được lần bị từ chối: ${String(err)}`);
    }
  }

  // Mức dùng hôm nay (cho trang giám sát).
  async today(now = new Date()): Promise<{ commands: number; costUsd: number }> {
    const day = vnDay(now);
    const [commands, cost] = await Promise.all([this.limits.peek('agent-day', day), this.limits.peek('agent-cost', day)]);
    return { commands: commands.count, costUsd: fromMicroUsd(cost.count) };
  }

  // Bước 38: chi phí chạy tự động hôm nay và trần riêng.
  async proactiveToday(now = new Date()): Promise<{ costUsd: number; limitUsd: number }> {
    const [cost, limitUsd] = await Promise.all([this.limits.peek('agent-cost-auto', vnDay(now)), this.number('agent.proactive_daily_cost_usd')]);
    return { costUsd: fromMicroUsd(cost.count), limitUsd };
  }

  // Bước 41: chi phí hôm nay và trần của từng nhóm người dùng.
  async groupsToday(now = new Date()): Promise<Record<AgentUserGroup, { costUsd: number; limitUsd: number }>> {
    const day = vnDay(now);
    const rows = await Promise.all(
      AGENT_USER_GROUPS.map(async (g) => {
        const [cost, limitUsd] = await Promise.all([this.limits.peek(COST_COUNTER[g], day), this.number(COST_LIMIT[g])]);
        return [g, { costUsd: fromMicroUsd(cost.count), limitUsd }] as const;
      }),
    );
    return Object.fromEntries(rows) as Record<AgentUserGroup, { costUsd: number; limitUsd: number }>;
  }

  // Bước 41: số lượt bị chặn theo nhóm, cộng qua các ngày (YYYY-MM-DD giờ Việt Nam).
  async blockedCounts(days: string[]): Promise<Record<AgentUserGroup, number>> {
    const out = { staff: 0, student: 0, public: 0, library: 0 } as Record<AgentUserGroup, number>;
    for (const g of AGENT_USER_GROUPS) {
      const counts = await Promise.all(days.map((d) => this.limits.peek('agent-blocked', `${d}:${g}`)));
      out[g] = counts.reduce((s, c) => s + c.count, 0);
    }
    return out;
  }

  // Bước 42: bong bóng chat của nhân sự – công tắc và số lệnh còn lại hôm nay của chính người này.
  async staffStatus(userId: string, now = new Date()): Promise<{ enabled: boolean; remaining: number; limit: number }> {
    const [enabled, used, limit] = await Promise.all([this.agentEnabled(), this.limits.peek('agent-day-user', `${vnDay(now)}:${userId}`), this.number('agent.daily_per_user')]);
    return { enabled, remaining: Math.max(0, limit - used.count), limit };
  }

  // Bước 41: số câu em đã hỏi hôm nay và hạn mức (trang "Hỏi bài").
  async studentUsage(userId: string, now = new Date()): Promise<{ used: number; limit: number }> {
    const [used, limit] = await Promise.all([this.limits.peek('agent-study-user', `${vnDay(now)}:${userId}`), this.number('agent.student_daily_per_user')]);
    return { used: used.count, limit };
  }

  async limitsNow(): Promise<{ perUser: number; total: number; costUsd: number; hourlyAlert: number }> {
    const [perUser, total, costUsd, hourlyAlert] = await Promise.all([
      this.number('agent.daily_per_user'),
      this.number('agent.daily_total'),
      this.number('agent.daily_cost_usd'),
      this.number('agent.hourly_alert'),
    ]);
    return { perUser, total, costUsd, hourlyAlert };
  }

  private quotaError(reason: AgentBlockReason, message: string): HttpException {
    return new AgentBlockedException(reason, message, HttpStatus.TOO_MANY_REQUESTS);
  }

  private async number(key: NumberKey): Promise<number> {
    return Number(await this.settings.effective(key));
  }

  private emit(event: AgentGuardEvent): void {
    for (const listener of this.listeners) {
      listener(event).catch((err) => this.logger.error(`Lỗi xử lý sự kiện giám sát AI: ${String(err)}`));
    }
  }
}
