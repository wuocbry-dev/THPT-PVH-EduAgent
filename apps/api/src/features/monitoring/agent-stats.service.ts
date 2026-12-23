import { Injectable } from '@nestjs/common';
import {
  CANDIDATE_STATUSES,
  AGENT_RUN_SOURCES,
  AGENT_STATS_MAX_DAYS,
  AGENT_SWITCH_KEYS,
  AGENT_USER_GROUPS,
  agentSourceGroup,
  type AgentFeedbackStatsDto,
  type AgentGroupStatDto,
  type AgentSourceStatDto,
  type AgentStatsDto,
  type AgentSwitchKey,
  type CandidateStatus,
  type LibraryScoutStatsDto,
} from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AgentGuardService } from '../agent/agent-guard.service.js';
import { vnDay } from '../agent/agent-guard-rules.js';
import { SettingsService } from '../settings/settings.service.js';
import { MonitoringAlertsService } from './monitoring-alerts.service.js';

const DAY_MS = 24 * 60 * 60 * 1000;
// Lỗi tool vì thiếu quyền: từ bước 47 withAudit đánh dấu `meta.denied` (ForbiddenException); dòng cũ hơn nhận theo thông
// điệp của assertPermission / các ForbiddenException trong service.
const DENIED_SQL = `(payload->'meta'->>'denied') = 'true' OR (payload->>'error') ILIKE '%không có quyền%' OR (payload->>'error') ILIKE '%không được%'`;

// Thống kê AI Agent (bước 27) cho trang /admin/giam-sat-ai, quyền system:read.
// Chỉ đếm từ audit_logs (agent.chat, agent:<tool>) và agent_actions: CHỈ số lượng và tên tool,
// không bao giờ đọc hay trả tham số tool, nội dung lệnh, câu trả lời hay giá trị điểm.
// Bước 38: thời gian chạy trung bình theo tool (payload.meta.ms), số lượt/lỗi/bỏ qua/chi phí theo nguồn chạy
// (chat, bản tin, trực hệ thống, tác vụ định kỳ), trần chi phí chạy tự động, và CHỈ số lượng tác vụ định kỳ.
// Nguồn và tên tool của một lượt trò chuyện, đọc từ dòng nhật ký agent.chat.
function runInfo(payload: unknown): { source: string; tools: string[] } {
  const params = (payload as { params?: { source?: string; tools?: unknown } } | null)?.params;
  const tools = Array.isArray(params?.tools) ? params.tools.filter((t): t is string => typeof t === 'string') : [];
  return { source: params?.source ?? 'chat', tools };
}

@Injectable()
export class AgentStatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly guard: AgentGuardService,
    private readonly settings: SettingsService,
    private readonly alerts: MonitoringAlertsService,
  ) {}

  async stats(actor: AuthUser, days: number): Promise<AgentStatsDto> {
    assertPermission(actor, 'system:read');
    const span = Math.min(Math.max(days, 1), AGENT_STATS_MAX_DAYS);
    const since = new Date(Date.now() - span * DAY_MS);
    const [perDay, deniedPerDay, byRole, tools, actions, today, limits, switches, alerts, sources, skipped, proactive, routines] = await Promise.all([
      this.prisma.$queryRaw<{ day: string; channel: string; commands: number; errors: number; flagged: number; cost: number | null }[]>`
        SELECT to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, lower(channel::text) AS channel,
               count(*)::int AS commands,
               count(*) FILTER (WHERE payload->>'ok' = 'false')::int AS errors,
               count(*) FILTER (WHERE payload->'params'->>'flagged' = 'true')::int AS flagged,
               sum((payload->'params'->>'costUsd')::numeric)::float AS cost
        FROM audit_logs
        WHERE action = 'agent.chat' AND created_at >= ${since}
        GROUP BY 1, 2`,
      // Bước 47: lượt tool bị từ chối vì thiếu quyền theo ngày (chỉ đếm dòng audit agent:<tool>, không đọc tham số).
      this.prisma.$queryRawUnsafe<{ day: string; denied: number }[]>(
        `SELECT to_char(created_at AT TIME ZONE 'Asia/Ho_Chi_Minh', 'YYYY-MM-DD') AS day, count(*)::int AS denied
         FROM audit_logs
         WHERE action LIKE 'agent:%' AND created_at >= $1 AND payload->>'ok' = 'false' AND (${DENIED_SQL})
         GROUP BY 1`,
        since,
      ),
      this.prisma.$queryRaw<{ role: string; commands: number }[]>`
        SELECT r.code AS role, count(*)::int AS commands
        FROM audit_logs a
        JOIN user_roles ur ON ur.user_id = a.user_id
        JOIN roles r ON r.id = ur.role_id
        WHERE a.action = 'agent.chat' AND a.created_at >= ${since}
        GROUP BY 1
        ORDER BY 2 DESC`,
      this.prisma.$queryRawUnsafe<{ tool: string; calls: number; errors: number; denied: number; avg_ms: number | null }[]>(
        `SELECT substring(action FROM 7) AS tool, count(*)::int AS calls,
                count(*) FILTER (WHERE payload->>'ok' = 'false')::int AS errors,
                count(*) FILTER (WHERE payload->>'ok' = 'false' AND (${DENIED_SQL}))::int AS denied,
                avg((payload->'meta'->>'ms')::numeric) FILTER (WHERE payload->'meta'->>'ms' ~ '^[0-9]+$')::float AS avg_ms
         FROM audit_logs
         WHERE action LIKE 'agent:%' AND created_at >= $1
         GROUP BY 1
         ORDER BY 2 DESC
         LIMIT 50`,
        since,
      ),
      this.prisma.agentAction.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      this.guard.today(),
      this.guard.limitsNow(),
      Promise.all(AGENT_SWITCH_KEYS.map(async (k) => [k, (await this.settings.effective(k)) === 'true'] as const)),
      this.alerts.list(actor, false, ['agent_abuse', 'agent_quota', 'agent_switch'], 30),
      this.prisma.$queryRaw<{ source: string; runs: number; errors: number; cost: number | null }[]>`
        SELECT coalesce(payload->'params'->>'source', 'chat') AS source, count(*)::int AS runs,
               count(*) FILTER (WHERE payload->>'ok' = 'false')::int AS errors,
               sum((payload->'params'->>'costUsd')::numeric)::float AS cost
        FROM audit_logs
        WHERE action = 'agent.chat' AND created_at >= ${since}
        GROUP BY 1`,
      // Lượt bỏ qua: bản tin gửi dạng gạch đầu dòng, chẩn đoán không chạy, tác vụ định kỳ bị chặn trước khi gọi Claude.
      this.prisma.$queryRaw<{ source: string; skipped: number }[]>`
        SELECT CASE action WHEN 'agent.brief' THEN 'brief' WHEN 'agent.ops' THEN 'ops' ELSE 'routine' END AS source, count(*)::int AS skipped
        FROM audit_logs
        WHERE created_at >= ${since}
          AND ((action = 'agent.brief' AND payload->'params'->>'claude' = 'false')
            OR (action = 'agent.ops' AND payload->>'ok' = 'false')
            OR (action = 'agent.routine_run' AND payload->'params'->>'outcome' = 'skipped'))
        GROUP BY 1`,
      this.guard.proactiveToday(),
      this.prisma.$queryRaw<{ total: number; enabled: number; owners: number }[]>`
        SELECT count(*)::int AS total, count(*) FILTER (WHERE enabled)::int AS enabled, count(DISTINCT owner_id)::int AS owners
        FROM agent_routines`,
    ]);
    const bySource: AgentSourceStatDto[] = AGENT_RUN_SOURCES.map((source) => {
      const row = sources.find((r) => r.source === source);
      return {
        source,
        runs: row?.runs ?? 0,
        errors: row?.errors ?? 0,
        skipped: skipped.find((r) => r.source === source)?.skipped ?? 0,
        costUsd: Math.round((row?.cost ?? 0) * 10_000) / 10_000,
      };
    });

    // Đủ mọi ngày trong khoảng (ngày không có lệnh = 0), cũ trước mới sau.
    const dayList = Array.from({ length: span }, (_, i) => vnDay(new Date(Date.now() - (span - 1 - i) * DAY_MS)));

    // Bước 41: nhân sự / học sinh / khách trên website – số lượt, lỗi, chi phí (từ nhật ký), lượt bị chặn (bộ đếm theo ngày),
    // chi phí hôm nay và trần riêng của từng nhóm.
    const [blocked, groupsToday] = await Promise.all([this.guard.blockedCounts(dayList), this.guard.groupsToday()]);
    const groups: AgentGroupStatDto[] = AGENT_USER_GROUPS.map((group) => {
      const rows = bySource.filter((s) => agentSourceGroup(s.source as (typeof AGENT_RUN_SOURCES)[number]) === group);
      return {
        group,
        runs: rows.reduce((s, r) => s + r.runs, 0),
        errors: rows.reduce((s, r) => s + r.errors, 0),
        blocked: blocked[group],
        costUsd: Math.round(rows.reduce((s, r) => s + r.costUsd, 0) * 10_000) / 10_000,
        todayCostUsd: Math.round(groupsToday[group].costUsd * 10_000) / 10_000,
        limitUsd: groupsToday[group].limitUsd,
      };
    });
    const feedback = await this.feedbackStats();
    const libraryScout = await this.libraryScoutStats(since, bySource.find((s) => s.source === 'library_scout'), groupsToday.library);
    return {
      days: dayList.map((day) => {
        const rows = perDay.filter((r) => r.day === day);
        const sum = (f: (r: (typeof rows)[number]) => number) => rows.reduce((s, r) => s + f(r), 0);
        return {
          day,
          web: sum((r) => (r.channel === 'web' ? r.commands : 0)),
          telegram: sum((r) => (r.channel === 'telegram' ? r.commands : 0)),
          errors: sum((r) => r.errors),
          flagged: sum((r) => r.flagged),
          costUsd: Math.round(sum((r) => r.cost ?? 0) * 10_000) / 10_000,
          denied: deniedPerDay.find((r) => r.day === day)?.denied ?? 0,
        };
      }),
      byRole,
      tools: tools.map(({ avg_ms, ...t }) => ({ ...t, avgMs: avg_ms === null ? null : Math.round(avg_ms) })),
      actions: actions.map((a) => ({ status: a.status, count: a._count._all })).sort((x, y) => y.count - x.count),
      today: { ...today, limits },
      switches: Object.fromEntries(switches) as Record<AgentSwitchKey, boolean>,
      alerts,
      sources: bySource,
      proactive,
      routines: routines[0] ?? { total: 0, enabled: 0, owners: 0 },
      groups,
      feedback,
      libraryScout,
    };
  }

  // Bước 44: trợ lý tìm tài liệu – số lượt và chi phí (từ nhật ký agent.chat), đề xuất theo trạng thái trong khoảng, tỉ lệ
  // duyệt (đã duyệt / đã xử lý), số ý bị bỏ vì sai trích dẫn. Chỉ số lượng.
  private async libraryScoutStats(
    since: Date,
    source: AgentSourceStatDto | undefined,
    today: { costUsd: number; limitUsd: number },
  ): Promise<LibraryScoutStatsDto> {
    const [groups, dropped, runs] = await Promise.all([
      this.prisma.libraryCandidate.groupBy({ by: ['status'], where: { createdAt: { gte: since } }, _count: { _all: true } }),
      this.prisma.libraryCandidate.aggregate({ where: { createdAt: { gte: since } }, _sum: { droppedPoints: true } }),
      // Bước 46: lượt đã chạy (có chi phí ghi lại) trong khoảng – chi phí trung bình, tỉ lệ dừng vì hết ngân sách lượt.
      this.prisma.$queryRaw<{ ran: number; cost: number | null; budget_stops: number }[]>`
        SELECT count(*)::int AS ran, sum(cost_usd)::float AS cost, count(*) FILTER (WHERE end_kind = 'BUDGET')::int AS budget_stops
        FROM library_scout_runs
        WHERE created_at >= ${since} AND cost_usd IS NOT NULL AND end_kind IS NOT NULL AND end_kind <> 'BLOCKED'`,
    ]);
    const ran = runs[0]?.ran ?? 0;
    const totalCost = runs[0]?.cost ?? 0;
    const byStatus = Object.fromEntries(CANDIDATE_STATUSES.map((s) => [s, groups.find((g) => g.status === s)?._count._all ?? 0])) as Record<CandidateStatus, number>;
    const decided = byStatus.APPROVED + byStatus.REJECTED;
    return {
      runs: source?.runs ?? 0,
      costUsd: source?.costUsd ?? 0,
      limitUsd: today.limitUsd,
      byStatus,
      approvalRate: decided > 0 ? Math.round((byStatus.APPROVED / decided) * 100) / 100 : null,
      discardedCitations: dropped._sum.droppedPoints ?? 0,
      avgRunCostUsd: ran > 0 ? Math.round((totalCost / ran) * 10_000) / 10_000 : null,
      costPerApprovedUsd: byStatus.APPROVED > 0 ? Math.round((totalCost / byStatus.APPROVED) * 10_000) / 10_000 : null,
      budgetStopRate: ran > 0 ? Math.round(((runs[0]?.budget_stops ?? 0) / ran) * 100) / 100 : null,
    };
  }

  // Bước 42: tỉ lệ hài lòng 30 ngày (chỉ số lượng; bảng agent_feedback không có nội dung).
  private async feedbackStats(): Promise<AgentFeedbackStatsDto> {
    const days = 30;
    const since = new Date(Date.now() - days * DAY_MS);
    const [bySource, byTool, reasons, recent] = await Promise.all([
      this.prisma.$queryRaw<{ source: string; up: number; down: number }[]>`
        SELECT coalesce(r.payload->'params'->>'source', 'chat') AS source,
               count(*) FILTER (WHERE f.rating = 'UP')::int AS up, count(*) FILTER (WHERE f.rating = 'DOWN')::int AS down
        FROM agent_feedback f JOIN audit_logs r ON r.id = f.run_id
        WHERE f.updated_at >= ${since} GROUP BY 1 ORDER BY 1`,
      this.prisma.$queryRaw<{ tool: string; up: number; down: number }[]>`
        SELECT t.tool, count(*) FILTER (WHERE f.rating = 'UP')::int AS up, count(*) FILTER (WHERE f.rating = 'DOWN')::int AS down
        FROM agent_feedback f JOIN audit_logs r ON r.id = f.run_id
        CROSS JOIN LATERAL jsonb_array_elements_text(
          CASE WHEN jsonb_typeof(r.payload->'params'->'tools') = 'array' THEN r.payload->'params'->'tools' ELSE '[]'::jsonb END
        ) AS t(tool)
        WHERE f.updated_at >= ${since} GROUP BY 1 ORDER BY (count(*)) DESC LIMIT 30`,
      this.prisma.$queryRaw<{ reason: string; count: number }[]>`
        SELECT reason::text AS reason, count(*)::int AS count FROM agent_feedback
        WHERE rating = 'DOWN' AND reason IS NOT NULL AND updated_at >= ${since} GROUP BY 1 ORDER BY 2 DESC`,
      this.prisma.agentFeedback.findMany({
        where: { rating: 'DOWN', updatedAt: { gte: since } },
        orderBy: { updatedAt: 'desc' },
        take: 20,
        select: { updatedAt: true, reason: true, run: { select: { payload: true } } },
      }),
    ]);
    return {
      days,
      bySource,
      byTool,
      reasons,
      recentDown: recent.map((r) => ({ at: r.updatedAt.toISOString(), reason: r.reason, ...runInfo(r.run.payload) })),
    };
  }
}
