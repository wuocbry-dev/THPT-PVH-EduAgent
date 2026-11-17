"use client";

import { AGENT_USER_GROUPS, formatUsd, type AgentStatsDto, type AgentUserGroup } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";
import { useData } from "@/shared/lib/use-data";
import { Table } from "@/shared/ui";

// Bước 46 – khung CHỈ ĐỌC trên nhóm cấu hình Trợ lý AI: tổng các trần chi phí/ngày theo nhóm, × 30 ngày, chi phí thật 7 ngày gần
// nhất (từ nhật ký agent.chat, có cả lượt lỗi). Không đổi giá trị nào; bảng gợi ý chỉ để tham khảo (key 50 USD ~ 30 ngày).

const GROUP_LABELS: Record<AgentUserGroup, string> = {
  staff: "Nhân sự (đã gồm chạy tự động)",
  student: "Hỏi bài (học sinh)",
  public: "Hỏi nhà trường (khách)",
  library: "Trợ lý thư viện",
};

const SUGGESTED: [string, string][] = [
  ["agent.daily_cost_usd", "0,60"],
  ["agent.proactive_daily_cost_usd", "0,15 (nằm trong 0,60)"],
  ["agent.student_daily_cost_usd", "0,35"],
  ["agent.public_daily_cost_usd", "0,15"],
  ["agent.library_scout_daily_cost_usd", "0,30 (lịch mỗi ngày) hoặc 1 (lịch thứ Hai, thứ Năm / tắt); mặc định hiện tại 5 (≈ 150 USD/tháng, nhà trường chọn)"],
];

const loadStats = () => api<AgentStatsDto>("/monitoring/agent?days=7");

export function AiBudgetOverview() {
  const stats = useData(loadStats, undefined);
  if (stats.error) return <p className="text-sm text-muted">Không tải được số liệu chi phí AI ({stats.error}).</p>;
  if (!stats.data) return <p className="text-sm text-muted">Đang tải số liệu chi phí AI…</p>;
  const groups = AGENT_USER_GROUPS.map((g) => stats.data!.groups.find((x) => x.group === g) ?? { group: g, limitUsd: 0, costUsd: 0 });
  const dailyTotal = groups.reduce((s, g) => s + g.limitUsd, 0);
  const weekTotal = groups.reduce((s, g) => s + g.costUsd, 0);

  return (
    <div className="space-y-3 rounded-2xl border border-border bg-surface-muted p-4">
      <div>
        <h3 className="font-semibold text-navy">Tổng quan ngân sách AI</h3>
        <p className="text-sm text-muted">Chi phí là ước tính theo giá Anthropic; nếu dùng gateway, so với số tiền gateway báo đã trừ.</p>
      </div>
      <Table dense label="Trần chi phí mỗi ngày và chi phí 7 ngày gần nhất theo nhóm">
        <thead>
          <tr>
            <th scope="col">Nhóm</th>
            <th scope="col" className="text-right">Trần/ngày</th>
            <th scope="col" className="text-right">× 30 ngày</th>
            <th scope="col" className="text-right">Chi phí 7 ngày</th>
          </tr>
        </thead>
        <tbody className="tabular-nums">
          {groups.map((g) => (
            <tr key={g.group}>
              <td>{GROUP_LABELS[g.group]}</td>
              <td className="text-right">{formatUsd(g.limitUsd)}</td>
              <td className="text-right">{formatUsd(g.limitUsd * 30)}</td>
              <td className="text-right">{formatUsd(g.costUsd)}</td>
            </tr>
          ))}
          <tr className="font-semibold">
            <td>Tổng</td>
            <td className="text-right">{formatUsd(dailyTotal)}</td>
            <td className="text-right">{formatUsd(dailyTotal * 30)}</td>
            <td className="text-right">{formatUsd(weekTotal)}</td>
          </tr>
        </tbody>
      </Table>
      <p className="text-xs text-muted tabular-nums">
        Trong trần nhân sự, chạy tự động (bản tin, chẩn đoán, tác vụ định kỳ) tối đa {formatUsd(stats.data.proactive.limitUsd)}/ngày.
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
