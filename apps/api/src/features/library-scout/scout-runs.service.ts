import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { SCOUT_NO_RESULT_TEXT, SCOUT_RUN_STALE_MIN, type CandidateType, type ScoutRunDto, type ScoutRunEndKind } from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { vnDateTime } from '../agent-plans/plan-rules.js';
import { NotificationsService, vnDayMark } from '../notifications/notifications.service.js';
import { GRADE_LEVEL, gradeIdOf, levelOf } from '../academic/grade.js';

// Số lần bấm "Yêu cầu đề xuất thêm" của mỗi người mỗi ngày (giờ VN). Khoá `<userId>:<yyyy-MM-dd>`.
export const SCOUT_REQUEST_COUNTER = 'library-scout-request';
export const requestCounterKey = (userId: string | bigint, day: string) => `${userId}:${day}`;
const DAY_SEC = 26 * 60 * 60;
const ACTIVE = ['QUEUED', 'RUNNING'] as const;

const RUN_INCLUDE = {
  requester: { select: { fullName: true } },
  subject: { select: { name: true } },
  grade: GRADE_LEVEL,
  // Số đề xuất và số bị bỏ của lượt đếm từ chính các đề xuất, không lưu ở lượt.
  candidates: { select: { status: true } },
} satisfies Prisma.LibraryScoutRunInclude;
export type ScoutRunRow = Prisma.LibraryScoutRunGetPayload<{ include: typeof RUN_INCLUDE }>;

const countsOf = (row: { candidates: { status: string }[] }) => {
  const discarded = row.candidates.filter((c) => c.status === 'DISCARDED').length;
  return { proposed: row.candidates.length - discarded, discarded };
};

export interface RunOutcome {
  status: 'DONE' | 'FAILED';
  proposed: number;
  discarded: number;
  rejectedByRules: number;
  sourcesUsed: number;
  sourcesFailed: number;
  reason: string | null;
  // Bước 46: chi phí thật của lượt (cả khi lỗi), số vòng, model, cách kết thúc.
  costUsd: number;
  turns: number;
  model: string | null;
  endKind: ScoutRunEndKind;
}

export interface ManualRunInput {
  requestedBy: string;
  requested: number;
  count: number;
  subjectId: bigint | null;
  gradeLevel: number | null;
  type: CandidateType | null;
  note: string | null;
}

// Bước 45 – vòng đời của một lượt tìm (bảng library_scout_runs). CHỈ MỘT lượt QUEUED/RUNNING cùng lúc (index duy nhất một phần
// ở CSDL; vi phạm → 409 "lượt của ai, bắt đầu lúc nào"). Mọi lần kết thúc là cập nhật CÓ ĐIỀU KIỆN (RUNNING/QUEUED → …),
// nên hoàn lượt bấm và báo người bấm chỉ xảy ra đúng một lần dù lượt xong bình thường hay bị job dọn đánh FAILED.
@Injectable()
export class ScoutRunsService {
  private readonly logger = new Logger(ScoutRunsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimitService,
    private readonly notifications: NotificationsService,
  ) {}

  active(): Promise<ScoutRunRow | null> {
    return this.prisma.libraryScoutRun.findFirst({ where: { status: { in: [...ACTIVE] } }, include: RUN_INCLUDE, orderBy: { id: 'asc' } });
  }

  get(id: bigint): Promise<ScoutRunRow | null> {
    return this.prisma.libraryScoutRun.findUnique({ where: { id }, include: RUN_INCLUDE });
  }

  busyText(run: ScoutRunRow | null): string {
    if (!run) return 'Trợ lý đang tìm tài liệu, vui lòng thử lại sau ít phút';
    const who = run.trigger === 'AUTO' ? 'lượt tự động' : `lượt của ${run.requester?.fullName ?? 'một người dùng'}`;
    return `Trợ lý đang tìm (${who}, bắt đầu lúc ${vnDateTime((run.startedAt ?? run.createdAt).toISOString())}). Vui lòng thử lại khi lượt này xong.`;
  }

  async createManual(input: ManualRunInput): Promise<ScoutRunRow> {
    const { gradeLevel, ...run } = input;
    try {
      return await this.prisma.libraryScoutRun.create({
        data: { ...run, gradeId: await gradeIdOf(this.prisma, gradeLevel), requestedBy: BigInt(input.requestedBy), trigger: 'MANUAL', status: 'QUEUED' },
        include: RUN_INCLUDE,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(this.busyText(await this.active()));
      throw err;
    }
  }

  // Lượt tự động: tạo thẳng RUNNING. Đang có lượt khác → trả lượt đó (người gọi ghi SKIPPED và hẹn thử lại).
  async startAuto(count: number): Promise<{ run: ScoutRunRow } | { busy: ScoutRunRow | null }> {
    try {
      const run = await this.prisma.libraryScoutRun.create({
        data: { trigger: 'AUTO', requested: count, count, status: 'RUNNING', startedAt: new Date() },
        include: RUN_INCLUDE,
      });
      return { run };
    } catch (err) {
      if (isUniqueViolation(err)) return { busy: await this.active() };
      throw err;
    }
  }

  async recordSkipped(reason: string): Promise<void> {
    const now = new Date();
    await this.prisma.libraryScoutRun.create({
      data: { trigger: 'AUTO', requested: 1, count: 0, status: 'SKIPPED', reason: reason.slice(0, 300), startedAt: now, finishedAt: now },
    });
  }

  // QUEUED → RUNNING có điều kiện (job chạy lại, lượt đã bị dọn → không chạy).
  async claim(id: bigint): Promise<ScoutRunRow | null> {
    const { count } = await this.prisma.libraryScoutRun.updateMany({ where: { id, status: 'QUEUED' }, data: { status: 'RUNNING', startedAt: new Date() } });
    return count === 1 ? this.get(id) : null;
  }

  // RUNNING → DONE/FAILED có điều kiện. false = lượt đã bị dọn trước đó (đã hoàn lượt và báo rồi).
  async finish(run: ScoutRunRow, outcome: RunOutcome): Promise<boolean> {
    const { proposed, discarded: _discarded, ...saved } = outcome;
    const { count } = await this.prisma.libraryScoutRun.updateMany({
      where: { id: run.id, status: 'RUNNING' },
      data: { ...saved, reason: outcome.reason?.slice(0, 300) ?? null, finishedAt: new Date() },
    });
    if (count !== 1) return false;
    await this.afterSettled({ ...run, ...saved, proposed });
    return true;
  }

  // Lượt kẹt QUEUED/RUNNING quá SCOUT_RUN_STALE_MIN phút → FAILED (hoàn lượt bấm, báo người bấm). `all`: mọi lượt đang dở
  // (tiến trình vừa khởi động lại khi chạy nền không có Redis – không còn ai chạy lượt đó).
  async failStale(opts: { all?: boolean; reason?: string } = {}, now = new Date()): Promise<number> {
    const cutoff = new Date(now.getTime() - SCOUT_RUN_STALE_MIN * 60_000);
    const rows = await this.prisma.libraryScoutRun.findMany({
      where: {
        status: { in: [...ACTIVE] },
        ...(opts.all ? {} : { OR: [{ startedAt: { lt: cutoff } }, { startedAt: null, createdAt: { lt: cutoff } }] }),
      },
      include: RUN_INCLUDE,
    });
    const reason = (opts.reason ?? `Lượt tìm bị gián đoạn (quá ${SCOUT_RUN_STALE_MIN} phút chưa xong)`).slice(0, 300);
    let failed = 0;
    for (const row of rows) {
      const { count } = await this.prisma.libraryScoutRun.updateMany({
        where: { id: row.id, status: { in: [...ACTIVE] } },
        data: { status: 'FAILED', reason, finishedAt: now, endKind: 'ERROR' },
      });
      if (count !== 1) continue;
      failed++;
      await this.afterSettled({ ...row, proposed: countsOf(row).proposed, status: 'FAILED', reason });
    }
    if (failed > 0) this.logger.warn(`Đã dọn ${failed} lượt tìm tài liệu bị kẹt`);
    return failed;
  }

  recent(limit = 10): Promise<ScoutRunRow[]> {
    return this.prisma.libraryScoutRun.findMany({ include: RUN_INCLUDE, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: limit });
  }

  // Số lần bấm còn lại hôm nay của một người.
  async usedToday(userId: string, now = new Date()): Promise<number> {
    return (await this.limits.peek(SCOUT_REQUEST_COUNTER, requestCounterKey(userId, vnDayMark(now)))).count;
  }

  async countRequest(userId: string, now = new Date()): Promise<void> {
    await this.limits.increment(SCOUT_REQUEST_COUNTER, requestCounterKey(userId, vnDayMark(now)), DAY_SEC);
  }

  // Hoàn một lần bấm vào đúng ngày đã bấm (lượt qua nửa đêm vẫn hoàn vào ngày bấm). Không bao giờ xuống dưới 0.
  private async refund(userId: bigint, at: Date): Promise<void> {
    const key = requestCounterKey(userId, vnDayMark(at));
    if ((await this.limits.peek(SCOUT_REQUEST_COUNTER, key)).count > 0) await this.limits.increment(SCOUT_REQUEST_COUNTER, key, DAY_SEC, -1);
  }

  // Lượt tay vừa kết thúc: không ra đề xuất nào hoặc lỗi → hoàn lượt bấm; báo người bấm kênh web (chỉ số lượng + liên kết
  // trang qua loại tin, KHÔNG chép ghi chú).
  private async afterSettled(run: Pick<ScoutRunRow, 'id' | 'trigger' | 'requestedBy' | 'createdAt'> & { proposed: number; status: string; reason: string | null }) {
    if (run.trigger !== 'MANUAL' || !run.requestedBy) return;
    const refunded = run.status === 'FAILED' || run.proposed === 0;
    try {
      if (refunded) await this.refund(run.requestedBy, run.createdAt);
      const why = (run.reason ?? SCOUT_NO_RESULT_TEXT).replace(/[.\s]+$/, '');
      const message =
        run.status === 'DONE' && run.proposed > 0
          ? {
              title: 'Trợ lý thư viện đã tìm xong theo yêu cầu của bạn',
              body: `Trợ lý đã đề xuất ${run.proposed} tài liệu theo yêu cầu của bạn. Mở "Đề xuất từ trợ lý" để kiểm tra nguồn, giấy phép rồi duyệt.`,
            }
          : {
              title: run.status === 'FAILED' ? 'Lượt tìm tài liệu theo yêu cầu không hoàn thành' : 'Trợ lý thư viện chưa tìm được tài liệu theo yêu cầu',
              body: `${why}. Lượt bấm của bạn đã được hoàn lại.`,
            };
      await this.notifications.notify([{ userId: run.requestedBy, ...message }], 'web', {
        category: 'library_candidates',
        ref: { type: 'library_scout_run', id: run.id },
        webOnly: true,
      });
    } catch (err) {
      this.logger.error(`Không hoàn lượt/báo người bấm của lượt tìm #${run.id}: ${describeError(err)}`);
    }
  }
}

export function toRunDto(row: ScoutRunRow, viewerId: string | null): ScoutRunDto {
  return {
    id: row.id.toString(),
    trigger: row.trigger,
    status: row.status,
    requestedByName: row.requester?.fullName ?? null,
    mine: !!viewerId && row.requestedBy?.toString() === viewerId,
    requested: row.requested,
    count: row.count,
    type: row.type,
    subjectName: row.subject?.name ?? null,
    gradeLevel: levelOf(row),
    note: row.note,
    ...countsOf(row),
    rejectedByRules: row.rejectedByRules,
    sourcesUsed: row.sourcesUsed,
    sourcesFailed: row.sourcesFailed,
    reason: row.reason,
    createdAt: row.createdAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null,
    costUsd: row.costUsd === null ? null : Number(row.costUsd),
    turns: row.turns,
    model: row.model,
    endKind: row.endKind,
  };
}
