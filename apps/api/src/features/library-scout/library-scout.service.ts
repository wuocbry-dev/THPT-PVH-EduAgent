import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker, type Job } from 'bullmq';
import { assertPermission } from '../../common/guards/permission.js';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import {
  JOB_LIBRARY_SCOUT,
  JOB_LIBRARY_SCOUT_CLEANUP,
  JOB_LIBRARY_WATCH,
  LIBRARY_SCOUT_CLEANUP_CRON,
  LIBRARY_SCOUT_QUEUE,
  LIBRARY_WATCH_CRON,
  SCHEDULER_LIBRARY_SCOUT,
  SCHEDULER_LIBRARY_SCOUT_CLEANUP,
  SCHEDULER_LIBRARY_WATCH,
} from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { AGENT_BLOCK_REASON_TEXT, AgentBlockedException } from '../agent/agent-guard.service.js';
import { AgentService } from '../agent/agent.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { LibraryCandidatesService } from './library-candidates.service.js';
import { LibraryScoutTools } from './library-scout.tools.js';
import { LibrarySourcesService } from './library-sources.service.js';
import { LibraryWatchService } from './library-watch.service.js';
import { SCOUT_START_MESSAGE, scoutSystemPrompt } from './scout-prompt.js';
import { ScoutProposalsService, type ScoutRun } from './scout-proposals.service.js';
import { hostMatches } from './source-rules.js';

// Tác nhân hệ thống KHÔNG có quyền nào (không vai trò, audit userId rỗng, kênh scheduler). Tool của scout không gọi service
// nào cần quyền người dùng; mọi thứ khác (Trợ lý AI nhân sự, Hỏi bài, Hỏi nhà trường) không gọi được scout.
export const SCOUT_ACTOR: AuthUser = { id: '', email: null, fullName: 'Trợ lý thư viện', roles: [], permissions: [], mustChangePassword: false };
// Một lượt cần nhiều bước: đọc chỗ trống, tìm, mở trang, kiểm trùng, đề xuất (×5).
const SCOUT_MAX_TURNS = 40;

export type ScoutRunResult =
  | { ran: true; proposed: number; discarded: number }
  | { ran: false; reason: string };

// Bước 44 – trợ lý tìm tài liệu cho Thư viện số. Hàng đợi riêng `library-scout` (concurrency 1):
//   - lượt tìm hằng ngày theo `library.scout_time` (mặc định 02:30 giờ VN), chỉ khi `library.scout_enabled`;
//   - dọn đề xuất chờ quá 14 ngày (03:10), theo dõi link/tệp của tài liệu đã đăng (04:00 Chủ nhật).
// Lượt tìm đi qua AgentService.chat (nguồn library_scout: công tắc + trần chi phí riêng ở AgentGuardService), `tools: 'none'`
// + đúng bộ tool của scout; WebSearch chỉ khi LIBRARY_SCOUT_WEB_SEARCH=true, giới hạn tên miền các nguồn đang bật.
@Injectable()
export class LibraryScoutService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LibraryScoutService.name);
  private worker?: Worker;
  private running = false;
  private readonly jobsEnabled: boolean;
  private readonly webSearch: boolean;

  constructor(
    private readonly agent: AgentService,
    private readonly tools: LibraryScoutTools,
    private readonly sources: LibrarySourcesService,
    private readonly proposals: ScoutProposalsService,
    private readonly candidates: LibraryCandidatesService,
    private readonly watch: LibraryWatchService,
    private readonly settings: SettingsService,
    private readonly queue: QueueService,
    private readonly audit: AuditLogService,
    config: ConfigService<Env, true>,
  ) {
    this.jobsEnabled = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
    this.webSearch = config.get('LIBRARY_SCOUT_WEB_SEARCH', { infer: true });
  }

  async onApplicationBootstrap(): Promise<void> {
    // Đổi giờ chạy ở trang Cấu hình (audit setting.update) → đăng ký lại lịch ngay.
    this.audit.onRecorded(async (entry) => {
      const changes = (entry.params as { changes?: Record<string, unknown> } | undefined)?.changes;
      if (entry.action === 'setting.update' && entry.ok && changes && 'library.scout_time' in changes) await this.schedule();
    });
    const connection = this.queue.workerConnection();
    if (!this.jobsEnabled || !connection) return;
    this.worker = new Worker(LIBRARY_SCOUT_QUEUE, (job) => this.handle(job), { connection, prefix: this.queue.prefix, concurrency: 1 });
    this.worker.on('error', (err) => this.logger.error(`Worker ${LIBRARY_SCOUT_QUEUE}: ${describeError(err)}`));
    await this.schedule();
    await this.queue.upsertCron(LIBRARY_SCOUT_QUEUE, SCHEDULER_LIBRARY_SCOUT_CLEANUP, LIBRARY_SCOUT_CLEANUP_CRON, JOB_LIBRARY_SCOUT_CLEANUP, {});
    await this.queue.upsertCron(LIBRARY_SCOUT_QUEUE, SCHEDULER_LIBRARY_WATCH, LIBRARY_WATCH_CRON, JOB_LIBRARY_WATCH, {});
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  // Đăng ký (lại) giờ chạy hằng ngày theo library.scout_time (SettingsService gọi khi đổi giờ).
  async schedule(): Promise<void> {
    if (!this.jobsEnabled) return;
    const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(await this.settings.effective('library.scout_time'));
    if (!match) return;
    await this.queue.upsertCron(LIBRARY_SCOUT_QUEUE, SCHEDULER_LIBRARY_SCOUT, `${Number(match[2])} ${Number(match[1])} * * *`, JOB_LIBRARY_SCOUT, {});
  }

  private async handle(job: Job): Promise<unknown> {
    if (job.name === JOB_LIBRARY_SCOUT) return this.run();
    if (job.name === JOB_LIBRARY_SCOUT_CLEANUP) return this.candidates.expireStale();
    if (job.name === JOB_LIBRARY_WATCH) return this.watch.run();
    return null;
  }

  // ADMIN bấm "Chạy ngay" (trang Cấu hình / Giám sát AI): vẫn qua công tắc, trần chi phí, trần đề xuất mỗi ngày.
  async runNow(user: AuthUser): Promise<ScoutRunResult> {
    assertPermission(user, 'setting:manage');
    return this.run();
  }

  async run(): Promise<ScoutRunResult> {
    if (this.running) return { ran: false, reason: 'Trợ lý tìm tài liệu đang chạy' };
    this.running = true;
    try {
      return await this.runOnce();
    } finally {
      this.running = false;
    }
  }

  private async runOnce(): Promise<ScoutRunResult> {
    if ((await this.settings.effective('library.scout_enabled')) !== 'true') return { ran: false, reason: 'Trợ lý tìm tài liệu đang tắt' };
    const remaining = await this.proposals.remaining();
    if (remaining <= 0) return { ran: false, reason: 'Đã đủ số đề xuất của hôm nay' };
    const sources = await this.sources.enabled();
    if (sources.length === 0) return { ran: false, reason: 'Chưa có nguồn nào đang bật' };
    const domains = sources.map((s) => s.domain);
    const state: ScoutRun = { proposed: 0, discarded: 0, limit: remaining };
    try {
      await this.agent.chat({ user: SCOUT_ACTOR, channel: 'scheduler', source: 'library_scout' }, SCOUT_START_MESSAGE, {
        tools: 'none',
        extraTools: this.tools.buildTools(state),
        systemPrompt: scoutSystemPrompt({ sources, remaining, webSearch: this.webSearch }),
        maxTurns: SCOUT_MAX_TURNS,
        ...(this.webSearch ? { webSearch: { domains, allows: (d: string) => domains.some((allowed) => hostMatches(d.trim().toLowerCase(), allowed)) } } : {}),
      });
    } catch (err) {
      const reason = err instanceof AgentBlockedException ? AGENT_BLOCK_REASON_TEXT[err.reason] : 'Trợ lý tìm tài liệu không hoàn thành lượt tìm';
      if (!(err instanceof AgentBlockedException)) this.logger.error(`Lượt tìm tài liệu lỗi: ${describeError(err)}`);
      await this.summary(state, false, reason);
      if (state.proposed > 0) await this.candidates.notifyNew(state.proposed);
      return { ran: false, reason };
    }
    await this.summary(state, true);
    await this.candidates.notifyNew(state.proposed);
    return { ran: true, proposed: state.proposed, discarded: state.discarded };
  }

  private summary(state: ScoutRun, ok: boolean, reason?: string) {
    return this.audit.record({
      userId: null,
      channel: 'scheduler',
      action: 'library.scout_run',
      params: { proposed: state.proposed, discarded: state.discarded, ...(reason ? { reason } : {}) },
      ok,
    });
  }
}
