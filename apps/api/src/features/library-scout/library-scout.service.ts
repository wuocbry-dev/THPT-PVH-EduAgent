import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
  parseScoutNote,
  SCOUT_AUTO_RETRY_MIN,
  SCOUT_LOW_BUDGET_TEXT,
  SCOUT_MIN_RUN_BUDGET_USD,
  type ScoutAutoSchedule,
  type ScoutRunEndKind,
  type ScoutSubjectRef,
} from '@pvh/shared';
import { Worker, type Job } from 'bullmq';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import type { LibraryAllowedSource } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import {
  JOB_LIBRARY_SCOUT,
  JOB_LIBRARY_SCOUT_CLEANUP,
  JOB_LIBRARY_SCOUT_REQUEST,
  JOB_LIBRARY_WATCH,
  LIBRARY_SCOUT_CLEANUP_CRON,
  LIBRARY_SCOUT_QUEUE,
  LIBRARY_WATCH_CRON,
  SCHEDULER_LIBRARY_SCOUT,
  SCHEDULER_LIBRARY_SCOUT_CLEANUP,
  SCHEDULER_LIBRARY_WATCH,
} from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { AGENT_BLOCK_REASON_TEXT, AgentBlockedException, AgentGuardService } from '../agent/agent-guard.service.js';
import { AgentRunError, isBudgetStop, isTurnsStop, type AgentEffort } from '../agent/agent-run-settings.js';
import { AgentService } from '../agent/agent.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { vnDayMark } from '../notifications/notifications.service.js';
import { SettingsService } from '../settings/settings.service.js';
import { LibraryCandidatesService } from './library-candidates.service.js';
import { LibraryScoutTools } from './library-scout.tools.js';
import { LibrarySourcesService } from './library-sources.service.js';
import { LibraryWatchService } from './library-watch.service.js';
import { SCOUT_REQUEST_START_MESSAGE, SCOUT_START_MESSAGE, scoutSystemPrompt, type ScoutPromptRequest } from './scout-prompt.js';
import { newScoutRun, ScoutProposalsService, type ScoutRun } from './scout-proposals.service.js';
import { autoRunDue, budgetEnough, hasFilters, scoutRunBudget, scoutRunReason, scoutStopReason, type ScoutFilters } from './scout-rules.js';
import { ScoutRunsService, type ScoutRunRow } from './scout-runs.service.js';
import { hostMatches } from './source-rules.js';

// Tác nhân hệ thống KHÔNG có quyền nào (không vai trò, audit userId rỗng, kênh scheduler). Tool của scout không gọi service
// nào cần quyền người dùng; mọi thứ khác (Trợ lý AI nhân sự, Hỏi bài, Hỏi nhà trường) không gọi được scout.
export const SCOUT_ACTOR: AuthUser = { id: '', email: null, fullName: 'Trợ lý thư viện', roles: [], permissions: [], mustChangePassword: false };
// Một lượt cần nhiều bước: đọc chỗ trống, tìm, mở trang, kiểm trùng, đề xuất. Bước 46: 30 vòng (đọc gọn, đề xuất ngay).
export const SCOUT_MAX_TURNS = 30;
const RESTART_REASON = 'Máy chủ khởi động lại khi trợ lý đang tìm';

const EMPTY_OUTCOME = { proposed: 0, discarded: 0, rejectedByRules: 0, sourcesUsed: 0, sourcesFailed: 0, costUsd: 0, turns: 0 };

export type ScoutRunResult =
  | { ran: true; proposed: number; discarded: number }
  | { ran: false; reason: string };

// Bước 44 – trợ lý tìm tài liệu cho Thư viện số. Hàng đợi riêng `library-scout` (concurrency 1):
//   - lượt tự động hằng ngày theo `library.scout_time` (mặc định 02:30 giờ VN), chỉ khi `library.scout_enabled`;
//   - bước 45: lượt theo yêu cầu của thủ thư/BGH (job `request`), cùng hàng đợi; không có worker trong tiến trình (không
//     Redis, hoặc AGENT_PROACTIVE_ENABLED=false) thì chạy nền ngay trong tiến trình;
//   - dọn đề xuất chờ quá 14 ngày và lượt kẹt (03:10), theo dõi link/tệp của tài liệu đã đăng (04:00 Chủ nhật).
// Mỗi lượt là một dòng library_scout_runs; CHỈ MỘT lượt chờ/chạy cùng lúc (index duy nhất ở CSDL thay cờ trong bộ nhớ).
// Lượt tìm đi qua AgentService.chat (nguồn library_scout: công tắc + trần chi phí riêng ở AgentGuardService), `tools: 'none'`
// + đúng bộ tool của scout; WebSearch chỉ khi LIBRARY_SCOUT_WEB_SEARCH=true, giới hạn tên miền các nguồn đang bật.
@Injectable()
export class LibraryScoutService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LibraryScoutService.name);
  private worker?: Worker;
  private readonly jobsEnabled: boolean;
  private readonly webSearch: boolean;
  // Bước 46: model, effort, trần mỗi lượt riêng (LIBRARY_SCOUT_*); model trống = AGENT_MODEL.
  readonly model: string;
  private readonly effort: AgentEffort | undefined;
  private readonly runBudgetEnv: number;

  constructor(
    private readonly agent: AgentService,
    private readonly tools: LibraryScoutTools,
    private readonly sources: LibrarySourcesService,
    private readonly proposals: ScoutProposalsService,
    private readonly candidates: LibraryCandidatesService,
    private readonly watch: LibraryWatchService,
    private readonly runs: ScoutRunsService,
    private readonly settings: SettingsService,
    private readonly queue: QueueService,
    private readonly audit: AuditLogService,
    private readonly prisma: PrismaService,
    private readonly guard: AgentGuardService,
    config: ConfigService<Env, true>,
  ) {
    this.jobsEnabled = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
    this.webSearch = config.get('LIBRARY_SCOUT_WEB_SEARCH', { infer: true });
    this.model = config.get('LIBRARY_SCOUT_MODEL', { infer: true }) || config.get('AGENT_MODEL', { infer: true });
    this.effort = config.get('LIBRARY_SCOUT_EFFORT', { infer: true });
    this.runBudgetEnv = config.get('LIBRARY_SCOUT_RUN_BUDGET_USD', { infer: true });
  }

  // Bước 46: trần chi phí của lượt kế tiếp = min(LIBRARY_SCOUT_RUN_BUDGET_USD, số còn lại hôm nay của trần ngày).
  async budgetNow(): Promise<{ runMaxUsd: number; spentTodayUsd: number; dailyCapUsd: number; minRunUsd: number }> {
    const library = (await this.guard.groupsToday()).library;
    return {
      runMaxUsd: scoutRunBudget(this.runBudgetEnv, library.limitUsd, library.costUsd),
      spentTodayUsd: library.costUsd,
      dailyCapUsd: library.limitUsd,
      minRunUsd: SCOUT_MIN_RUN_BUDGET_USD,
    };
  }

  async autoSchedule(): Promise<{ schedule: ScoutAutoSchedule; time: string }> {
    const [schedule, time] = await Promise.all([this.settings.effective('library.scout_auto_schedule'), this.settings.effective('library.scout_time')]);
    return { schedule: (['daily', 'twice_weekly', 'off'].includes(schedule) ? schedule : 'daily') as ScoutAutoSchedule, time };
  }

  async onApplicationBootstrap(): Promise<void> {
    // Đổi giờ chạy ở trang Cấu hình (audit setting.update) → đăng ký lại lịch ngay.
    this.audit.onRecorded(async (entry) => {
      const changes = (entry.params as { changes?: Record<string, unknown> } | undefined)?.changes;
      if (entry.action === 'setting.update' && entry.ok && changes && 'library.scout_time' in changes) await this.schedule();
    });
    const connection = this.jobsEnabled ? this.queue.workerConnection() : undefined;
    // Chạy nền trong tiến trình: lượt đang dở lúc máy chủ tắt không còn ai chạy → dọn ngay (hoàn lượt bấm, báo người bấm).
    // Có hàng đợi: job còn trong Redis sẽ chạy tiếp, chỉ dọn lượt kẹt quá hạn.
    await this.runs.failStale(connection ? {} : { all: true, reason: RESTART_REASON }).catch((err) => this.logger.error(`Không dọn được lượt tìm dở: ${describeError(err)}`));
    if (!connection) return;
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
    if (job.name === JOB_LIBRARY_SCOUT) return this.run({ retry: (job.data as { retry?: unknown } | undefined)?.retry === true });
    if (job.name === JOB_LIBRARY_SCOUT_REQUEST) return this.runRequest(BigInt(String((job.data as { runId: string }).runId)));
    if (job.name === JOB_LIBRARY_SCOUT_CLEANUP) {
      await this.runs.failStale();
      return this.candidates.expireStale();
    }
    if (job.name === JOB_LIBRARY_WATCH) return this.watch.run();
    return null;
  }

  // Bước 45: đưa lượt tay (đã tạo QUEUED) vào hàng đợi; không có worker trong tiến trình thì chạy nền ngay tại đây.
  async dispatch(runId: bigint): Promise<void> {
    if (this.worker && (await this.queue.enqueue(LIBRARY_SCOUT_QUEUE, JOB_LIBRARY_SCOUT_REQUEST, { runId: runId.toString() }, `scout-request-${runId}`))) return;
    setImmediate(() => {
      this.runRequest(runId).catch((err) => this.logger.error(`Lượt tìm theo yêu cầu #${runId} lỗi: ${describeError(err)}`));
    });
  }

  // Lượt tự động. Trùng lúc lượt tay đang chạy → ghi SKIPPED kèm lý do và thử lại MỘT lần sau 30 phút.
  // Bước 46: job vẫn chạy mỗi ngày nhưng kiểm lịch (library.scout_auto_schedule) lúc chạy; ngày không chạy thì KHÔNG ghi lượt.
  async run(opts: { retry?: boolean; now?: Date } = {}): Promise<ScoutRunResult> {
    await this.runs.failStale();
    if ((await this.settings.effective('library.scout_enabled')) !== 'true') return { ran: false, reason: 'Trợ lý tìm tài liệu đang tắt' };
    if (!autoRunDue((await this.autoSchedule()).schedule, opts.now ?? new Date())) return { ran: false, reason: 'Hôm nay không có lượt tự động theo lịch' };
    const remaining = await this.proposals.remaining('AUTO');
    if (remaining <= 0) return this.skip('Đã đủ số đề xuất của hôm nay');
    const sources = await this.sources.enabled();
    if (sources.length === 0) return this.skip('Chưa có nguồn nào đang bật');
    const budget = await this.budgetNow();
    if (!budgetEnough(budget.runMaxUsd)) return this.skip(SCOUT_LOW_BUDGET_TEXT);
    const started = await this.runs.startAuto(remaining);
    if ('busy' in started) {
      const who = started.busy?.trigger === 'MANUAL' ? `lượt theo yêu cầu của ${started.busy.requester?.fullName ?? 'một người dùng'}` : 'một lượt khác';
      const reason = opts.retry
        ? `Đang có ${who} chạy; đã thử lại một lần, bỏ qua lượt tự động hôm nay`
        : `Đang có ${who} chạy; sẽ thử lại sau ${SCOUT_AUTO_RETRY_MIN} phút`;
      await this.runs.recordSkipped(reason);
      if (!opts.retry && this.worker) {
        await this.queue.enqueue(LIBRARY_SCOUT_QUEUE, JOB_LIBRARY_SCOUT, { retry: true }, `scout-retry-${vnDayMark().replaceAll('-', '')}`, SCOUT_AUTO_RETRY_MIN * 60_000);
      }
      return { ran: false, reason };
    }
    return this.execute(started.run, sources, budget.runMaxUsd);
  }

  // Lượt theo yêu cầu (QUEUED → RUNNING có điều kiện; lượt đã bị dọn thì thôi).
  async runRequest(runId: bigint): Promise<ScoutRunResult> {
    const run = await this.runs.claim(runId);
    if (!run) return { ran: false, reason: 'Lượt tìm không còn chờ chạy' };
    const sources = await this.sources.enabled();
    // Lượt đã xếp hàng nhưng lúc chạy không còn nguồn / không đủ ngân sách tối thiểu → FAILED (hoàn lượt bấm).
    const budget = await this.budgetNow();
    const blocked =
      sources.length === 0
        ? 'Chưa có nguồn nào đang bật – thêm hoặc bật nguồn ở trang Nguồn tài liệu'
        : !budgetEnough(budget.runMaxUsd)
          ? SCOUT_LOW_BUDGET_TEXT
          : null;
    if (blocked) {
      await this.runs.finish(run, { ...EMPTY_OUTCOME, status: 'FAILED', reason: blocked, model: null, endKind: 'BLOCKED' });
      return { ran: false, reason: blocked };
    }
    return this.execute(run, sources, budget.runMaxUsd);
  }

  private async skip(reason: string): Promise<ScoutRunResult> {
    await this.runs.recordSkipped(reason);
    return { ran: false, reason };
  }

  async subjectRefs(): Promise<ScoutSubjectRef[]> {
    const rows = await this.prisma.subject.findMany({ select: { id: true, name: true, code: true }, orderBy: { name: 'asc' } });
    return rows.map((s) => ({ id: s.id.toString(), name: s.name, code: s.code }));
  }

  private async execute(run: ScoutRunRow, sources: LibraryAllowedSource[], budgetUsd: number): Promise<ScoutRunResult> {
    const filters: ScoutFilters = { type: run.type, subjectId: run.subjectId?.toString() ?? null, subjectName: run.subject?.name ?? null, gradeLevel: run.gradeLevel };
    let request: ScoutPromptRequest | null = null;
    if (run.trigger === 'MANUAL') {
      // Nguyên văn ghi chú KHÔNG vào prompt: chỉ năm, kỳ thi, từ khoá đã tách (định hướng cứng đã lưu ở lượt).
      const parsed = run.note ? parseScoutNote(run.note, await this.subjectRefs()) : null;
      request = { ...filters, year: parsed?.year ?? null, exam: parsed?.exam ?? null, keywords: parsed?.keywords ?? [] };
    }
    const state: ScoutRun = newScoutRun({ runId: run.id, trigger: run.trigger, limit: run.count, filters: hasFilters(filters) ? filters : null });
    const domains = sources.map((s) => s.domain);
    // Bước 46: lý do dẫn đầu (lỗi, hoặc dừng giữa chừng), cách kết thúc, chi phí thật (cả khi lỗi) và số vòng của lượt.
    let failedReason: string | null = null;
    let stopReason: string | null = null;
    let endKind: ScoutRunEndKind = 'COMPLETED';
    let costUsd = 0;
    let turns = 0;
    try {
      const out = await this.agent.chat({ user: SCOUT_ACTOR, channel: 'scheduler', source: 'library_scout' }, request ? SCOUT_REQUEST_START_MESSAGE : SCOUT_START_MESSAGE, {
        tools: 'none',
        extraTools: this.tools.buildTools(state),
        systemPrompt: scoutSystemPrompt({ sources, remaining: run.count, webSearch: this.webSearch, request }),
        maxTurns: SCOUT_MAX_TURNS,
        model: this.model,
        maxBudgetUsd: budgetUsd,
        ...(this.effort ? { effort: this.effort } : {}),
        ...(this.webSearch ? { webSearch: { domains, allows: (d: string) => domains.some((allowed) => hostMatches(d.trim().toLowerCase(), allowed)) } } : {}),
      });
      costUsd = out.costUsd ?? 0;
      turns = out.numTurns ?? 0;
    } catch (err) {
      if (err instanceof AgentRunError) {
        costUsd = err.costUsd;
        turns = err.numTurns;
      }
      if (isBudgetStop(err) || isTurnsStop(err)) {
        // Dừng êm: đề xuất đã lưu luôn giữ; có đề xuất thì lượt vẫn DONE, không có thì FAILED (lượt tay được hoàn).
        endKind = isBudgetStop(err) ? 'BUDGET' : 'TURNS';
        stopReason = scoutStopReason(endKind, state.proposed, budgetUsd, SCOUT_MAX_TURNS);
        if (state.proposed === 0) failedReason = stopReason;
      } else if (err instanceof AgentBlockedException) {
        endKind = 'BLOCKED';
        failedReason = AGENT_BLOCK_REASON_TEXT[err.reason];
      } else {
        endKind = 'ERROR';
        failedReason = 'Trợ lý tìm tài liệu không hoàn thành lượt tìm';
        this.logger.error(`Lượt tìm tài liệu lỗi: ${describeError(err)}`);
      }
    }
    const health = await this.sources.recordHealth(state.health).catch((err) => {
      this.logger.error(`Không ghi được sức khoẻ nguồn: ${describeError(err)}`);
      return { used: 0, failed: 0, usedNames: [] as string[] };
    });
    const reason = scoutRunReason({
      trigger: run.trigger,
      failedReason: failedReason ?? stopReason,
      proposed: state.proposed,
      sourcesUsed: health.used,
      sourcesFailed: health.failed,
      usedSourceNames: health.usedNames,
    });
    await this.runs.finish(run, {
      status: failedReason ? 'FAILED' : 'DONE',
      proposed: state.proposed,
      discarded: state.discarded,
      rejectedByRules: state.rejectedByRules,
      sourcesUsed: health.used,
      sourcesFailed: health.failed,
      reason,
      costUsd: Math.round(costUsd * 10_000) / 10_000,
      turns,
      model: this.model,
      endKind,
    });
    await this.summary(run, state, !failedReason, failedReason ?? stopReason, { costUsd, endKind });
    if (state.proposed > 0) await this.candidates.notifyNew(state.proposed, run.requestedBy);
    return failedReason ? { ran: false, reason: failedReason } : { ran: true, proposed: state.proposed, discarded: state.discarded };
  }

  private summary(run: ScoutRunRow, state: ScoutRun, ok: boolean, reason: string | null, extra: { costUsd: number; endKind: ScoutRunEndKind }) {
    return this.audit.record({
      userId: null,
      channel: 'scheduler',
      action: 'library.scout_run',
      targetType: 'library_scout_run',
      targetId: run.id.toString(),
      params: {
        trigger: run.trigger,
        proposed: state.proposed,
        discarded: state.discarded,
        rejectedByRules: state.rejectedByRules,
        costUsd: Math.round(extra.costUsd * 10_000) / 10_000,
        endKind: extra.endKind,
        ...(reason ? { reason } : {}),
      },
      ok,
    });
  }
}
