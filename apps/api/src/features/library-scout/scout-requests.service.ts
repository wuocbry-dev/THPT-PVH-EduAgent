import { BadRequestException, ConflictException, HttpException, HttpStatus, Injectable } from '@nestjs/common';
import {
  mergeScoutFilters,
  normalizeScoutNote,
  parseScoutNote,
  SCOUT_LOW_BUDGET_TEXT,
  SCOUT_MANUAL_PER_USER_DEFAULT,
  SCOUT_NOTE_HINT,
  SCOUT_REQUEST_MAX_COUNT,
  scoutNoteProblem,
  scoutUnderstoodText,
  type ScoutRequestResultDto,
  type ScoutRequestStatusDto,
} from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { injectionSignals } from '../agent/agent-guard-rules.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { SettingsService } from '../settings/settings.service.js';
import type { ScoutRequestBody } from './dto/library-scout.dto.js';
import { LibraryScoutService } from './library-scout.service.js';
import { ScoutProposalsService } from './scout-proposals.service.js';
import { budgetEnough, manualGrant } from './scout-rules.js';
import { ScoutRunsService, toRunDto } from './scout-runs.service.js';

// Bước 45 – thủ thư/BGH bấm "Yêu cầu đề xuất thêm" (library:manage; ADMIN, giáo viên, học sinh → 403 trước khi đọc input).
// Kiểm theo thứ tự: ghi chú (chuẩn hoá, từ chối liên kết/ký tự lạ/tín hiệu chèn lệnh → 400) → công tắc (423) → lượt đang chạy
// (409) → số lần bấm của người này hôm nay (429) → trần toàn trường (còn ít hơn số xin thì chạy với số còn lại; hết → 429).
// Tạo lượt QUEUED rồi đưa vào hàng đợi, trả 202 ngay. Audit KHÔNG chép nguyên văn ghi chú (chỉ độ dài, cờ tín hiệu).
@Injectable()
export class ScoutRequestsService {
  constructor(
    private readonly runs: ScoutRunsService,
    private readonly scout: LibraryScoutService,
    private readonly proposals: ScoutProposalsService,
    private readonly settings: SettingsService,
    private readonly audit: AuditLogService,
  ) {}

  async request(user: AuthUser, body: ScoutRequestBody, ip?: string): Promise<ScoutRequestResultDto> {
    assertPermission(user, 'library:manage');
    const note = body.note ? normalizeScoutNote(body.note) : '';
    if (note) {
      const signals = injectionSignals(note);
      const problem = scoutNoteProblem(note) ?? (signals > 0 ? SCOUT_NOTE_HINT : null);
      if (problem) {
        await this.record(user, ip, false, { requested: body.count, noteLength: note.length, signals, rejected: 'note' });
        throw new BadRequestException(problem);
      }
    }
    const subjects = await this.scout.subjectRefs();
    if (body.subjectId && !subjects.some((s) => s.id === body.subjectId)) throw new BadRequestException('Môn học không tồn tại');

    if ((await this.settings.effective('library.scout_enabled')) !== 'true') {
      throw new HttpException('Trợ lý tìm tài liệu đang tắt. Quản trị hệ thống bật ở trang Cấu hình.', HttpStatus.LOCKED);
    }
    await this.runs.failStale();
    const active = await this.runs.active();
    if (active) throw new ConflictException(this.runs.busyText(active));
    const perUserMax = await this.perUserMax();
    if ((await this.runs.usedToday(user.id)) >= perUserMax) {
      throw new HttpException(
        `Hôm nay bạn đã dùng hết ${perUserMax} lần yêu cầu đề xuất thêm (còn 0). Lượt không ra đề xuất nào hoặc bị lỗi được hoàn lại.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    const grant = manualGrant(body.count, await this.proposals.dailyLimit('MANUAL'), await this.proposals.todayCount('MANUAL'));
    if (grant.count <= 0) {
      throw new HttpException('Hôm nay toàn trường đã dùng hết số đề xuất theo yêu cầu. Vui lòng thử lại vào ngày mai.', HttpStatus.TOO_MANY_REQUESTS);
    }
    // Bước 46: còn dưới ngân sách tối thiểu của một lượt → không tạo lượt, không trừ lần bấm.
    if (!budgetEnough((await this.scout.budgetNow()).runMaxUsd)) {
      throw new HttpException(`${SCOUT_LOW_BUDGET_TEXT}. Vui lòng thử lại vào ngày mai.`, HttpStatus.TOO_MANY_REQUESTS);
    }

    // Ô chọn người dùng > hiểu từ ghi chú; phần hiểu được thành định hướng CỨNG (máy chủ ép ở propose_candidate).
    const parsed = note ? parseScoutNote(note, subjects) : null;
    const filters = mergeScoutFilters({ type: body.type, subjectId: body.subjectId, gradeLevel: body.gradeLevel }, parsed);
    const run = await this.runs.createManual({
      requestedBy: user.id,
      requested: body.count,
      count: grant.count,
      subjectId: filters.subjectId ? BigInt(filters.subjectId) : null,
      gradeLevel: filters.gradeLevel,
      type: filters.type,
      note: note || null,
    });
    await this.runs.countRequest(user.id);
    await this.record(user, ip, true, {
      runId: run.id.toString(),
      requested: body.count,
      count: grant.count,
      type: filters.type,
      subjectId: filters.subjectId,
      gradeLevel: filters.gradeLevel,
      fromNote: filters.fromNote,
      noteLength: note.length,
      signals: 0,
    });
    await this.scout.dispatch(run.id);
    const subjectName = subjects.find((s) => s.id === filters.subjectId)?.name ?? null;
    return {
      runId: run.id.toString(),
      requested: body.count,
      count: grant.count,
      notice:
        grant.count < body.count
          ? `Hôm nay toàn trường chỉ còn ${grant.count} đề xuất theo yêu cầu nên trợ lý sẽ tìm ${grant.count} tài liệu.`
          : null,
      type: filters.type,
      subjectId: filters.subjectId,
      gradeLevel: filters.gradeLevel,
      understood: parsed
        ? scoutUnderstoodText({ type: filters.type, subjectName, gradeLevel: filters.gradeLevel, year: parsed.year ?? null, exam: parsed.exam ?? null })
        : null,
    };
  }

  async status(user: AuthUser): Promise<ScoutRequestStatusDto> {
    assertPermission(user, 'library:manage');
    await this.runs.failStale();
    const [active, recent, enabled, subjects, perUserMax, used, schoolMax, schoolUsed, budget, autoSchedule] = await Promise.all([
      this.runs.active(),
      this.runs.recent(10),
      this.settings.effective('library.scout_enabled'),
      this.scout.subjectRefs(),
      this.perUserMax(),
      this.runs.usedToday(user.id),
      this.proposals.dailyLimit('MANUAL'),
      this.proposals.todayCount('MANUAL'),
      this.scout.budgetNow(),
      this.scout.autoSchedule(),
    ]);
    return {
      enabled: enabled === 'true',
      active: active ? toRunDto(active, user.id) : null,
      remaining: { school: Math.max(0, schoolMax - schoolUsed), schoolMax, mine: Math.max(0, perUserMax - used), mineMax: perUserMax },
      maxPerRun: SCOUT_REQUEST_MAX_COUNT,
      recent: recent.map((r) => toRunDto(r, user.id)),
      subjects,
      budget: {
        runMaxUsd: budget.runMaxUsd,
        spentTodayUsd: Math.round(budget.spentTodayUsd * 10_000) / 10_000,
        dailyCapUsd: budget.dailyCapUsd,
        minRunUsd: budget.minRunUsd,
      },
      autoSchedule,
    };
  }

  private async perUserMax(): Promise<number> {
    const value = Number(await this.settings.effective('library.scout_manual_per_user'));
    return Number.isInteger(value) && value >= 1 ? Math.min(value, 10) : SCOUT_MANUAL_PER_USER_DEFAULT;
  }

  private record(user: AuthUser, ip: string | undefined, ok: boolean, params: Record<string, unknown>) {
    return this.audit.record({ userId: user.id, channel: 'web', action: 'library.scout_request', targetType: 'library_scout_run', targetId: params.runId as string | undefined, params, ok, ip });
  }
}
