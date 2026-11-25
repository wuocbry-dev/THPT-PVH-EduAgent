"use client";

import { AGENT_USER_GROUPS, formatUsd, type AgentStatsDto, type AgentUserGroup } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";
import { useData } from "@/shared/lib/use-data";
import { Alert, Table } from "@/shared/ui";

// Khung tổng quan ngân sách AI trên nhóm cấu hình Trợ lý AI. Trần chi phí/ngày lấy theo GIÁ TRỊ ĐANG GÕ trong form (chưa lưu
// cũng tính) để người quản trị sửa ở các ô phía trên và thấy ngay tổng × 30 ngày; chi phí thật 7 ngày lấy từ nhật ký
// agent.chat (có cả lượt lỗi). Khung không tự đổi giá trị nào; vượt "Ngân sách AI mỗi tháng" thì chỉ cảnh báo.

const GROUP_LABELS: Record<AgentUserGroup, string> = {
  staff: "Nhân sự (đã gồm chạy tự động)",
  student: "Hỏi bài (học sinh)",
  public: "Hỏi nhà trường (khách)",
  library: "Trợ lý thư viện",
};

// Khoá trần chi phí và công tắc của từng nhóm (nhóm đang tắt thì không tính vào tổng).
const GROUP_KEYS: Record<AgentUserGroup, { cap: string; switch?: string }> = {
  staff: { cap: "agent.daily_cost_usd", switch: "agent.enabled" },
  student: { cap: "agent.student_daily_cost_usd", switch: "agent.students_enabled" },
  public: { cap: "agent.public_daily_cost_usd", switch: "agent.public_enabled" },
  library: { cap: "agent.library_scout_daily_cost_usd", switch: "library.scout_enabled" },
};

const SUGGESTED: [string, string][] = [
  ["agent.daily_cost_usd", "0,60"],
  ["agent.proactive_daily_cost_usd", "0,15 (nằm trong 0,60)"],
  ["agent.student_daily_cost_usd", "0,35"],
  ["agent.public_daily_cost_usd", "0,15"],
  ["agent.library_scout_daily_cost_usd", "0,30 (lịch mỗi ngày) hoặc 1 (lịch thứ Hai, thứ Năm / tắt)"],
];

const SCHEDULE_NOTE: Record<string, string> = {
  twice_weekly: "lịch tự động 2 lần mỗi tuần: thực tế thường thấp hơn nhiều, trừ khi thủ thư/BGH bấm thêm hằng ngày",
  off: "lượt tự động đang tắt: chỉ tốn khi thủ thư/BGH bấm \"Yêu cầu đề xuất thêm\"",
};

const loadStats = () => api<AgentStatsDto>("/monitoring/agent?days=7");

// Ô tiền USD: chấp nhận dấu phẩy thập phân; trống hoặc sai thì coi như chưa nhập.
const usd = (value: string | undefined): number | null => {
  const n = Number((value ?? "").trim().replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
};

// Tổng trần × 30 ngày theo giá trị đang gõ (bỏ nhóm đang tắt), cho dòng tóm tắt và cảnh báo luôn hiện ở mục Trợ lý AI.
export function aiBudgetSummary(values: Record<string, string>): { monthText: string; budgetText: string; over: boolean } {
  const allOff = values["agent.enabled"] === "false";
  const daily = allOff
    ? 0
    : AGENT_USER_GROUPS.reduce((sum, group) => {
        const keys = GROUP_KEYS[group];
        return keys.switch && values[keys.switch] === "false" ? sum : sum + (usd(values[keys.cap]) ?? 0);
      }, 0);
  const budget = usd(values["agent.monthly_budget_usd"]);
  return { monthText: formatUsd(daily * 30), budgetText: formatUsd(budget ?? 0), over: budget !== null && daily * 30 > budget };
}

export function AiBudgetOverview({ values }: { values: Record<string, string> }) {
  const stats = useData(loadStats, undefined);
  if (stats.error) return <p className="text-sm text-muted">Không tải được số liệu chi phí AI ({stats.error}).</p>;
  if (!stats.data) return <p className="text-sm text-muted">Đang tải số liệu chi phí AI…</p>;

  const allOff = values["agent.enabled"] === "false";
  const rows = AGENT_USER_GROUPS.map((group) => {
    const keys = GROUP_KEYS[group];
    const saved = stats.data!.groups.find((x) => x.group === group);
    const enabled = !allOff && (keys.switch ? values[keys.switch] !== "false" : true);
    const cap = usd(values[keys.cap]) ?? saved?.limitUsd ?? 0;
    return { group, enabled, cap, cost: saved?.costUsd ?? 0 };
  });
  const dailyTotal = rows.reduce((s, r) => s + (r.enabled ? r.cap : 0), 0);
  const monthTotal = dailyTotal * 30;
  const weekTotal = rows.reduce((s, r) => s + r.cost, 0);
  const budget = usd(values["agent.monthly_budget_usd"]);
  const proactive = usd(values["agent.proactive_daily_cost_usd"]) ?? stats.data.proactive.limitUsd;
  const scheduleNote = SCHEDULE_NOTE[values["library.scout_auto_schedule"] ?? ""];

  return (
    <div className="space-y-3 py-2">
      <p className="text-sm text-muted">
        Sửa các ô trần chi phí ở trên thì bảng tính lại ngay (bấm &quot;Lưu cấu hình&quot; để áp dụng). Chi phí là ước tính theo giá Anthropic; nếu
        dùng gateway, so với số tiền gateway báo đã trừ.
      </p>
      <Table dense label="Trần chi phí mỗi ngày và chi phí 7 ngày gần nhất theo nhóm">
        <thead>
          <tr>
            <th scope="col">Nhóm</th>
            <th scope="col" className="text-right">
              Trần/ngày
            </th>
            <th scope="col" className="text-right">
              Tối đa 30 ngày
            </th>
            <th scope="col" className="text-right">
              Chi phí 7 ngày
            </th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {rows.map((r) => (
            <tr key={r.group} className={r.enabled ? undefined : "text-muted"}>
              <td>
                {GROUP_LABELS[r.group]}
                {!r.enabled && " (đang tắt, không tính)"}
              </td>
              <td className="text-right">{formatUsd(r.cap)}</td>
              <td className="text-right">{r.enabled ? formatUsd(r.cap * 30) : "–"}</td>
              <td className="text-right">{formatUsd(r.cost)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td>Tổng</td>
            <td className="text-right">{formatUsd(dailyTotal)}</td>
            <td className="text-right">{formatUsd(monthTotal)}</td>
            <td className="text-right">{formatUsd(weekTotal)}</td>
          </tr>
        </tbody>
      </Table>
      {budget !== null &&
        (monthTotal > budget ? (
          <Alert tone="warning" title="Tổng trần vượt ngân sách tháng">
            Tổng trần × 30 ngày là {formatUsd(monthTotal)}, cao hơn ngân sách {formatUsd(budget)}. Nếu mọi phần đều dùng hết trần mỗi ngày,
            ngân sách sẽ hết sau khoảng {Math.max(1, Math.floor(budget / dailyTotal))} ngày. Hạ các trần ở trên hoặc tắt bớt phần không dùng.
          </Alert>
        ) : (
          <p className="text-sm text-success">
            Tổng trần × 30 ngày ({formatUsd(monthTotal)}) nằm trong ngân sách tháng {formatUsd(budget)}.
          </p>
        ))}
      <p className="text-xs text-muted tabular-nums">
        Trong trần nhân sự, chạy tự động (bản tin, chẩn đoán, tác vụ định kỳ) tối đa {formatUsd(proactive)}/ngày.
        {scheduleNote && ` Trợ lý thư viện: ${scheduleNote}.`} Cột &quot;Tối đa 30 ngày&quot; là mức trần, chi phí thật thường thấp hơn.
      </p>
      <details className="text-sm">
        <summary className="cursor-pointer font-medium text-navy">Gợi ý cho key 50 USD dùng khoảng 30 ngày (chỉ tham khảo)</summary>
        <ul className="mt-2 space-y-1 text-muted">
          {SUGGESTED.map(([key, value]) => (
            <li key={key}>
              <code className="text-xs">{key}</code>: {value} USD/ngày
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}
