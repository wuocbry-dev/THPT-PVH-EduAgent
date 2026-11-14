import { Injectable, Logger, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Worker, type Job } from 'bullmq';
import { describeError } from '../../common/logging/log-format.js';
import type { Env } from '../../config/env.validation.js';
import {
  AGENT_QUEUE,
  AGENT_RECONCILE_CRON,
  JOB_AGENT_RECONCILE,
  JOB_BRIEF,
  JOB_OPS,
  JOB_ROUTINE,
  JOB_TASK_DIGEST,
  SCHEDULER_AGENT_RECONCILE,
  TIME_ZONE,
} from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { SystemErrorsService } from '../monitoring/system-errors.service.js';
import { AgentOpsService } from './agent-ops.service.js';
import { BriefService } from './brief.service.js';
import { RoutineRunnerService } from './routine-runner.service.js';
import { TaskDigestService } from './task-digest.service.js';

// Worker hàng đợi `agent` (bước 38): bản tin sáng (mỗi người một lịch), tác vụ định kỳ (mỗi tác vụ một lịch),
// chẩn đoán cảnh báo (job một lần), đối chiếu lịch lúc khởi động và 00:05 mỗi ngày.
// Tắt khi thiếu Redis hoặc AGENT_PROACTIVE_ENABLED=false (e2e).
@Injectable()
export class ProactiveJobsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(ProactiveJobsService.name);
  private worker?: Worker;
  private readonly enabled: boolean;

  constructor(
    private readonly queue: QueueService,
    private readonly briefs: BriefService,
    private readonly routines: RoutineRunnerService,
    private readonly ops: AgentOpsService,
    private readonly digest: TaskDigestService,
    private readonly systemErrors: SystemErrorsService,
    config: ConfigService<Env, true>,
  ) {
    this.enabled = config.get('AGENT_PROACTIVE_ENABLED', { infer: true });
  }

  async onApplicationBootstrap(): Promise<void> {
    const connection = this.queue.workerConnection();
    if (!this.enabled || !connection) return;
    // Một lượt agent có thể mất vài chục giây; chạy song song ít để không dồn chi phí.
    this.worker = new Worker(AGENT_QUEUE, (job) => this.handle(job), { connection, prefix: this.queue.prefix, concurrency: 2 });
    this.worker.on('error', (err) => this.logger.error(`Worker ${AGENT_QUEUE}: ${describeError(err)}`));
    this.worker.on('failed', (job, err) => {
      if (job) void this.systemErrors.recordJob(AGENT_QUEUE, job.name, job.attemptsMade, err, true);
    });
    this.worker.on('completed', () => void this.systemErrors.jobSucceeded(AGENT_QUEUE));
    try {
      await this.queue
        .queue(AGENT_QUEUE)
        ?.upsertJobScheduler(SCHEDULER_AGENT_RECONCILE, { pattern: AGENT_RECONCILE_CRON, tz: TIME_ZONE }, { name: JOB_AGENT_RECONCILE, opts: { removeOnComplete: true, removeOnFail: 50 } });
      await this.digest.schedule();
      await this.reconcile();
    } catch (err) {
      this.logger.error(`Không dựng được lịch của agent chủ động: ${describeError(err)}`);
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  private handle(job: Job): Promise<unknown> {
    const data = job.data as Record<string, string>;
    switch (job.name) {
      case JOB_BRIEF:
        return this.briefs.run(data.userId);
      case JOB_ROUTINE:
        return this.routines.run(data.routineId);
      case JOB_OPS:
        return this.ops.diagnose(data.alertId);
      case JOB_TASK_DIGEST:
        return this.digest.runAll();
      case JOB_AGENT_RECONCILE:
        return this.reconcile();
      default:
        return Promise.resolve(null);
    }
  }

  private async reconcile() {
    const [briefs, routines] = await Promise.all([this.briefs.reconcile(), this.routines.reconcile()]);
    if (briefs.scheduled + routines.scheduled > 0) {
      this.logger.log(`Lịch agent chủ động: ${briefs.scheduled} bản tin, ${routines.scheduled} tác vụ định kỳ`);
    }
    return { briefs, routines };
  }
}
