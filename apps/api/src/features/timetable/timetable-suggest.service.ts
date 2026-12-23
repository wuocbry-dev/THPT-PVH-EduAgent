import { randomInt } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { DEFAULT_SUGGEST_WEIGHTS, type TimetableSuggestionDto, type TimetableSuggestWeights } from '@pvh/shared';
import { Worker, type Job } from 'bullmq';
import { assertPermission } from '../../common/guards/permission.js';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import { sanitizeErrorMessage } from '../../common/utils/sanitize-error.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { JOB_SUGGEST, TIMETABLE_QUEUE } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { assertYearOpen } from '../academic/school-year-guard.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import type { SuggestInput, SuggestionsQuery } from './dto/timetable-smart.dto.js';
import { runSolver, SolverCancelled, type SolverRun } from './solver/run-solver.js';
import { hardViolations, type SolverInput, type SolverResult } from './solver/timetable-solver.js';
import { TimetableService } from './timetable.service.js';
import { STANDARD_ROOM_KIND } from '../academic/catalog.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { className } from '../academic/class-name.js';

interface SuggestParams {
  weights: TimetableSuggestWeights;
  maxSameSubjectPerDay: number;
  seed: number;
  timeLimitSec: number;
}

const INCLUDE = {
  semester: { select: { number: true, schoolYearId: true } },
  baseVersion: { select: { name: true } },
} satisfies Prisma.TimetableSuggestionInclude;
type Row = Prisma.TimetableSuggestionGetPayload<{ include: typeof INCLUDE }>;

const PROGRESS_WRITE_MS = 1000;

// Bước 40 (thay bước 25) – gợi ý xếp thời khoá biểu. Hàng đợi `timetable` (concurrency 1), mỗi học kỳ chỉ một lần đang
// chờ/chạy (index duy nhất một phần, 409 nếu đã có). Bộ xếp (hàm thuần solver/timetable-solver.ts) chạy trong worker_threads,
// huỷ = terminate worker. Kết quả là phiên bản DRAFT MỚI: không đụng bản đã công bố, không bao giờ tự công bố. Quyền:
// `timetable:manage` (chỉ BGH); năm học đã kết thúc thì chặn.
@Injectable()
export class TimetableSuggestService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(TimetableSuggestService.name);
  private worker?: Worker;
  private readonly runs = new Map<string, SolverRun>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly timetable: TimetableService,
    private readonly queue: QueueService,
    private readonly audit: AuditLogService,
    private readonly notifications: NotificationsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    // Lần chạy dở của tiến trình trước (máy chủ khởi động lại) không bao giờ xong: đánh dấu lỗi để BGH chạy lại.
    await this.prisma.timetableSuggestion
      .updateMany({ where: { status: 'RUNNING' }, data: { status: 'FAILED', error: 'Máy chủ khởi động lại khi đang xếp; hãy chạy lại', finishedAt: new Date() } })
      .catch(() => undefined);
    const connection = this.queue.workerConnection();
    if (!connection) return;
    this.worker = new Worker(TIMETABLE_QUEUE, (job) => this.handle(job), { connection, prefix: this.queue.prefix, concurrency: 1 });
    this.worker.on('error', (err) => this.logger.error(`Worker ${TIMETABLE_QUEUE}: ${describeError(err)}`));
  }

  async onModuleDestroy(): Promise<void> {
    for (const run of this.runs.values()) await run.cancel().catch(() => undefined);
    await this.worker?.close();
  }

  private handle(job: Job): Promise<unknown> {
    if (job.name !== JOB_SUGGEST) return Promise.resolve(null);
    return this.run(String((job.data as { suggestionId: string }).suggestionId));
  }

  // ───────────── API ─────────────

  async start(actor: AuthUser, input: SuggestInput, ip?: string): Promise<TimetableSuggestionDto> {
    assertPermission(actor, 'timetable:manage');
    const semester = await this.prisma.semester.findUnique({ where: { id: parseId(input.semesterId) } });
    if (!semester) throw new NotFoundException('Không tìm thấy học kỳ');
    await assertYearOpen(this.prisma, semester.schoolYearId);
    let baseId: bigint | null = null;
    if (input.baseVersionId) {
      const base = await this.prisma.timetable.findUnique({ where: { id: parseId(input.baseVersionId) } });
      if (!base || base.semesterId !== semester.id) throw new BadRequestException('Phiên bản gốc phải thuộc cùng học kỳ');
      baseId = base.id;
    }
    const params: SuggestParams = {
      weights: input.weights,
      maxSameSubjectPerDay: input.maxSameSubjectPerDay,
      seed: input.seed ?? randomInt(1, 2_147_483_647),
      timeLimitSec: input.timeLimitSec,
    };
    const name = input.name?.trim() || `Gợi ý xếp lịch ${semesterName(semester)}`;
    return this.enqueue(actor, semester.id, baseId, name, params, ip);
  }

  // "Thử lại với hạt giống khác": cùng học kỳ, phiên bản gốc và trọng số, hạt giống mới.
  async retry(actor: AuthUser, id: string, ip?: string): Promise<TimetableSuggestionDto> {
    assertPermission(actor, 'timetable:manage');
    const old = await this.rowOrThrow(id);
    await assertYearOpen(this.prisma, old.semester.schoolYearId);
    const params = { ...(old.params as unknown as SuggestParams), seed: randomInt(1, 2_147_483_647) };
    return this.enqueue(actor, old.semesterId, old.baseVersionId, old.name, params, ip);
  }

  async cancel(actor: AuthUser, id: string, ip?: string): Promise<TimetableSuggestionDto> {
    assertPermission(actor, 'timetable:manage');
    const row = await this.rowOrThrow(id);
    const { count } = await this.prisma.timetableSuggestion.updateMany({
      where: { id: row.id, status: { in: ['QUEUED', 'RUNNING'] } },
      data: { status: 'CANCELLED', finishedAt: new Date() },
    });
    if (count === 0) throw new ConflictException('Lần gợi ý này đã kết thúc, không huỷ được');
    await this.runs.get(row.id.toString())?.cancel();
    await this.record(actor, 'timetable.suggest_cancel', row.id, ip, {});
    return toDto(await this.rowOrThrow(id));
  }

  async get(actor: AuthUser, id: string): Promise<TimetableSuggestionDto> {
    assertPermission(actor, 'timetable:manage');
    return toDto(await this.rowOrThrow(id));
  }

  async list(actor: AuthUser, query: SuggestionsQuery): Promise<TimetableSuggestionDto[]> {
    assertPermission(actor, 'timetable:manage');
    const rows = await this.prisma.timetableSuggestion.findMany({
      where: { semesterId: query.semesterId ? parseId(query.semesterId) : undefined },
      include: INCLUDE,
      orderBy: { id: 'desc' },
      take: 20,
    });
    return rows.map(toDto);
  }

  // Lần gợi ý gần nhất (tool explain_timetable_gaps của Trợ lý AI): của học kỳ chỉ định, hoặc mới nhất mọi học kỳ.
  async latest(actor: AuthUser, semesterId?: string): Promise<TimetableSuggestionDto | null> {
    assertPermission(actor, 'timetable:manage');
    const row = await this.prisma.timetableSuggestion.findFirst({
      where: { semesterId: semesterId ? parseId(semesterId) : undefined, status: { in: ['DONE', 'FAILED', 'RUNNING', 'QUEUED'] } },
      include: INCLUDE,
      orderBy: { id: 'desc' },
    });
    return row ? toDto(row) : null;
  }

  // ───────────── Chạy ─────────────

  private async enqueue(actor: AuthUser, semesterId: bigint, baseId: bigint | null, name: string, params: SuggestParams, ip?: string) {
    let row: Row;
    try {
      row = await this.prisma.timetableSuggestion.create({
        data: { semesterId, baseVersionId: baseId, name, params: params as unknown as Prisma.InputJsonObject, createdBy: BigInt(actor.id) },
        include: INCLUDE,
      });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Học kỳ này đang có một lần gợi ý xếp lịch chưa xong; hãy chờ hoặc huỷ lần đó');
      throw err;
    }
    await this.record(actor, 'timetable.suggest', row.id, ip, { semesterId: semesterId.toString(), base: baseId?.toString() ?? null, seed: params.seed });
    const queued = await this.queue.enqueue(TIMETABLE_QUEUE, JOB_SUGGEST, { suggestionId: row.id.toString() }, `suggest-${row.id}`);
    if (!queued) void this.run(row.id.toString());
    return toDto(row);
  }

  // Một lần gợi ý: QUEUED → RUNNING (có điều kiện; đã huỷ thì bỏ qua), dựng dữ liệu, chạy bộ xếp trong worker, lưu bản nháp.
  async run(id: string): Promise<void> {
    const sid = parseId(id);
    const claimed = await this.prisma.timetableSuggestion.updateMany({
      where: { id: sid, status: 'QUEUED' },
      data: { status: 'RUNNING', startedAt: new Date(), progress: 0 },
    });
    if (claimed.count === 0) return;
    const row = await this.prisma.timetableSuggestion.findUniqueOrThrow({ where: { id: sid }, include: INCLUDE });
    try {
      const input = await this.buildInput(row);
      let lastWrite = 0;
      const run = runSolver(input, (percent) => {
        const now = Date.now();
        if (now - lastWrite < PROGRESS_WRITE_MS) return;
        lastWrite = now;
        void this.prisma.timetableSuggestion
          .updateMany({ where: { id: sid, status: 'RUNNING' }, data: { progress: Math.min(99, Math.max(0, Math.round(percent))) } })
          .catch(() => undefined);
      });
      this.runs.set(id, run);
      const result = await run.promise.finally(() => this.runs.delete(id));
      const problems = hardViolations(input, result.placements);
      if (problems.length > 0) throw new Error(`Kết quả vi phạm ràng buộc: ${problems.slice(0, 3).join('; ')}`);
      const versionId = await this.save(row, result);
      const done = await this.prisma.timetableSuggestion.updateMany({
        where: { id: sid, status: 'RUNNING' },
        data: { status: 'DONE', progress: 100, finishedAt: new Date(), resultVersionId: versionId, result: summary(result) as unknown as Prisma.InputJsonObject },
      });
      if (done.count === 0) {
        // Bị huỷ đúng lúc lưu: bỏ bản nháp vừa tạo.
        await this.prisma.timetable.delete({ where: { id: versionId } }).catch(() => undefined);
        return;
      }
      await this.audit.record({
        userId: row.createdBy.toString(),
        channel: 'scheduler',
        action: 'timetable.suggest_done',
        targetType: 'timetable_suggestion',
        targetId: id,
        params: { placed: result.placedPeriods, total: result.totalPeriods, unplaced: result.unplaced.length, version: versionId.toString() },
        ok: true,
      });
      await this.notifications.notify(
        [
          {
            userId: row.createdBy,
            title: 'Gợi ý xếp lịch đã xong',
            body: `"${row.name}": xếp được ${result.placedPeriods}/${result.totalPeriods} tiết${result.unplaced.length ? `, còn ${result.unplaced.length} phân công chưa đủ tiết (xem lý do)` : ''}. Bản nháp mới đã sẵn sàng để chỉnh trên lưới; chưa công bố.`,
          },
        ],
        'web',
      );
    } catch (err) {
      if (err instanceof SolverCancelled) return;
      const message = sanitizeErrorMessage(err instanceof Error ? err.message : String(err)).slice(0, 500);
      this.logger.warn(`Gợi ý xếp lịch ${id} lỗi: ${message}`);
      await this.prisma.timetableSuggestion.updateMany({
        where: { id: sid, status: 'RUNNING' },
        data: { status: 'FAILED', error: message, finishedAt: new Date() },
      });
    }
  }

  private async buildInput(row: Row): Promise<SolverInput> {
    const params = row.params as unknown as SuggestParams;
    const [frame, assignments, fixed, rooms, locked] = await Promise.all([
      this.timetable.getFrame(),
      this.prisma.teachingAssignment.findMany({
        where: { class: { schoolYearId: row.semester.schoolYearId }, OR: [{ semesterId: null }, { semesterId: row.semesterId }] },
        include: { class: { include: { grade: true } }, subject: { include: { roomKind: true } }, teacher: { select: { id: true, fullName: true } } },
      }),
      this.prisma.fixedPeriod.findMany(),
      this.prisma.room.findMany({ where: { roomKind: { code: { not: STANDARD_ROOM_KIND } } }, include: { roomKind: true } }),
      row.baseVersionId ? this.prisma.timetableSlot.findMany({ where: { timetableId: row.baseVersionId, locked: true } }) : Promise.resolve([]),
    ]);
    const classMap = new Map<string, SolverInput['classes'][number]>();
    for (const a of assignments) {
      const c = a.class;
      if (classMap.has(c.id.toString())) continue;
      classMap.set(c.id.toString(), {
        id: c.id.toString(),
        name: className(c),
        sessions: c.sessions,
        blocked: fixed.filter((f) => f.gradeLevel === null || f.gradeLevel === c.grade.level).map((f) => ({ day: f.day, period: f.period })),
      });
    }
    const teacherIds = [...new Set(assignments.map((a) => a.teacherId))];
    const [homerooms, unavailable] = await Promise.all([
      this.prisma.schoolClass.findMany({
        where: { schoolYearId: row.semester.schoolYearId, homeroomTeacherId: { in: teacherIds } },
        include: { grade: true },
      }),
      this.prisma.teacherUnavailability.findMany({ where: { teacherId: { in: teacherIds } } }),
    ]);
    const teachers: SolverInput['teachers'] = teacherIds.map((tid) => {
      const name = assignments.find((a) => a.teacherId === tid)!.teacher.fullName;
      const meetings = homerooms
        .filter((c) => c.homeroomTeacherId === tid)
        .flatMap((c) => fixed.filter((f) => f.kind === 'CLASS_MEETING' && (f.gradeLevel === null || f.gradeLevel === c.grade.level)));
      return {
        id: tid.toString(),
        name,
        blocked: meetings.map((f) => ({ day: f.day, period: f.period })),
        unavailable: unavailable.filter((u) => u.teacherId === tid).map((u) => ({ day: u.day, period: u.period })),
      };
    });
    return {
      days: frame.days,
      periods: frame.periods.map((p) => ({ no: p.no, session: p.session })),
      classes: [...classMap.values()],
      teachers,
      rooms: rooms.map((r) => ({ id: r.id.toString(), name: r.name, kind: r.roomKind.name })),
      lessons: assignments.map((a) => ({
        assignmentId: a.id.toString(),
        classId: a.classId.toString(),
        teacherId: a.teacherId.toString(),
        subjectName: a.subject.name,
        periodsPerWeek: a.periodsPerWeek,
        roomKind: a.subject.roomKind?.name ?? null,
        prefersDouble: a.subject.prefersDouble,
      })),
      locked: locked.map((s) => ({ assignmentId: s.assignmentId.toString(), day: s.day, period: s.period, roomId: s.roomId?.toString() ?? null })),
      weights: params.weights ?? DEFAULT_SUGGEST_WEIGHTS,
      maxSameSubjectPerDay: params.maxSameSubjectPerDay ?? 2,
      seed: params.seed,
      timeLimitMs: (params.timeLimitSec ?? 60) * 1000,
    };
  }

  // Lưu kết quả thành phiên bản DRAFT mới (ô khoá vẫn khoá). Ràng buộc duy nhất của CSDL là chốt chặn cuối.
  private async save(row: Row, result: SolverResult): Promise<bigint> {
    const assignments = await this.prisma.teachingAssignment.findMany({
      where: { id: { in: [...new Set(result.placements.map((p) => BigInt(p.assignmentId)))] } },
      select: { id: true, classId: true, teacherId: true },
    });
    const byId = new Map(assignments.map((a) => [a.id.toString(), a]));
    return this.prisma.$transaction(async (tx) => {
      const version = await tx.timetable.create({ data: { semesterId: row.semesterId, name: row.name, createdBy: row.createdBy } });
      const data: Prisma.TimetableSlotCreateManyInput[] = result.placements.map((p) => {
        const a = byId.get(p.assignmentId)!;
        return {
          timetableId: version.id,
          day: p.day,
          period: p.period,
          classId: a.classId,
          assignmentId: a.id,
          teacherId: a.teacherId,
          roomId: p.roomId ? BigInt(p.roomId) : null,
          locked: p.locked,
        };
      });
      if (data.length > 0) await tx.timetableSlot.createMany({ data });
      return version.id;
    });
  }

  private async rowOrThrow(id: string): Promise<Row> {
    const row = await this.prisma.timetableSuggestion.findUnique({ where: { id: parseId(id) }, include: INCLUDE });
    if (!row) throw new NotFoundException('Không tìm thấy lần gợi ý xếp lịch');
    return row;
  }

  private record(actor: AuthUser, action: string, id: bigint, ip: string | undefined, params: Record<string, unknown>) {
    return this.audit.record({ userId: actor.id, channel: 'web', action, targetType: 'timetable_suggestion', targetId: id.toString(), params, ok: true, ip });
  }
}

interface StoredResult {
  totalPeriods: number;
  placedPeriods: number;
  lockedPeriods: number;
  unplaced: SolverResult['unplaced'];
  penalty: number;
  penaltyParts: SolverResult['penaltyParts'];
  warnings: string[];
}

function summary(r: SolverResult): StoredResult {
  return {
    totalPeriods: r.totalPeriods,
    placedPeriods: r.placedPeriods,
    lockedPeriods: r.placements.filter((p) => p.locked).length,
    unplaced: r.unplaced.slice(0, 200),
    penalty: r.penalty,
    penaltyParts: r.penaltyParts,
    warnings: r.warnings.slice(0, 50),
  };
}

function toDto(r: Row): TimetableSuggestionDto {
  const params = r.params as unknown as SuggestParams;
  const result = r.result as unknown as StoredResult | null;
  return {
    id: r.id.toString(),
    semesterId: r.semesterId.toString(),
    semesterName: semesterName(r.semester),
    name: r.name,
    baseVersionId: r.baseVersionId?.toString() ?? null,
    baseVersionName: r.baseVersion?.name ?? null,
    resultVersionId: r.resultVersionId?.toString() ?? null,
    status: r.status,
    progress: r.progress,
    weights: params.weights,
    maxSameSubjectPerDay: params.maxSameSubjectPerDay,
    seed: params.seed,
    createdAt: r.createdAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    error: r.error,
    totalPeriods: result?.totalPeriods ?? null,
    placedPeriods: result?.placedPeriods ?? null,
    lockedPeriods: result?.lockedPeriods ?? null,
    unplaced: (result?.unplaced ?? []).map((u) => ({
      assignmentId: u.assignmentId,
      className: u.className,
      subjectName: u.subjectName,
      teacherName: u.teacherName,
      missing: u.missing,
      reasons: u.reasons,
    })),
    penalty: result?.penalty ?? null,
    penaltyParts: result?.penaltyParts ?? null,
    warnings: result?.warnings ?? [],
  };
}
