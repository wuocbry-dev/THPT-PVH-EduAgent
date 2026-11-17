"use client";

import {
  AGENT_FEEDBACK_REASON_NAMES,
  AGENT_RUN_SOURCE_NAMES,
  AGENT_SWITCH_KEYS,
  AGENT_USER_GROUP_NAMES,
  CANDIDATE_STATUS_NAMES,
  CANDIDATE_STATUSES,
  ALERT_KIND_NAMES,
  ROLE_NAMES,
  SETTING_META,
  type AgentFeedbackReason,
  type AgentRunSource,
  type AgentStatsDto,
  type AgentSwitchKey,
  type Role,
} from "@pvh/shared";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { getAgentStats, setAgentSwitch } from "../api/monitoring-api";
import { HourBars } from "./charts";
import { EmptyState, errorClass, ErrorState, Skeleton, Table, useConfirm } from "@/shared/ui";

const REFRESH_MS = 60_000;
const DAYS = [7, 14, 30] as const;
const ACTION_STATUS: Record<string, string> = {
  PENDING: "Chờ xác nhận",
  CONFIRMED: "Đã xác nhận",
  DONE: "Đã thực hiện",
  FAILED: "Thực hiện lỗi",
  CANCELLED: "Bị huỷ",
  EXPIRED: "Hết hạn",
};
const th = "py-1 pr-3 font-normal";
const dayLabel = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;
const usd = (v: number) => `${v.toLocaleString("vi-VN", { maximumFractionDigits: 4 })} USD`;
const percent = (used: number, limit: number) => (limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0);

// Trang Trợ lý AI của cổng /admin (bước 27): chỉ số lượng và tên tool, không có nội dung hội thoại.
export function AgentMonitor() {
  const [days, setDays] = useState<number>(14);
  const { data, error, reload } = useData(getAgentStats, days);

  useEffect(() => {
    const timer = setInterval(reload, REFRESH_MS);
    return () => clearInterval(timer);
  }, [reload]);

  if (error && !data) return <ErrorState message={error} onRetry={reload} />;
  if (!data) return <Skeleton />;
  return <AgentStats data={data} days={days} onDays={setDays} reload={reload} />;
}

function AgentStats({ data, days, onDays, reload }: { data: AgentStatsDto; days: number; onDays: (d: number) => void; reload: () => void }) {
  const total = data.days.reduce((s, d) => s + d.web + d.telegram, 0);
  const errors = data.days.reduce((s, d) => s + d.errors, 0);
  const flagged = data.days.reduce((s, d) => s + d.flagged, 0);
  const cost = data.days.reduce((s, d) => s + d.costUsd, 0);
  const denied = data.days.reduce((s, d) => s + d.denied, 0);
  const { today } = data;

  return (
    <div className="space-y-6">
      <Switches switches={data.switches} reload={reload} />

      <section aria-labelledby="ai-hom-nay" className="space-y-2">
        <h2 id="ai-hom-nay" className="text-lg font-semibold">
          Hôm nay
        </h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Meter label="Lệnh toàn hệ thống" used={today.commands} limit={today.limits.total} text={`${today.commands.toLocaleString("vi-VN")} / ${today.limits.total.toLocaleString("vi-VN")}`} />
          <Meter label="Chi phí Claude" used={today.costUsd} limit={today.limits.costUsd} text={`${usd(today.costUsd)} / ${usd(today.limits.costUsd)}`} />
          <Tile label="Trần mỗi người/ngày" value={`${today.limits.perUser.toLocaleString("vi-VN")} lệnh`} />
          <Tile label="Báo lạm dụng khi một người quá" value={`${today.limits.hourlyAlert.toLocaleString("vi-VN")} lệnh/giờ`} />
          <Meter
            label="Chi phí chạy tự động (bản tin, trực hệ thống, tác vụ)"
            used={data.proactive.costUsd}
            limit={data.proactive.limitUsd}
            text={`${usd(data.proactive.costUsd)} / ${usd(data.proactive.limitUsd)}`}
          />
          <Tile label="Tác vụ định kỳ đang bật" value={`${data.routines.enabled.toLocaleString("vi-VN")} / ${data.routines.total.toLocaleString("vi-VN")}`} />
          <Tile label="Số người đặt tác vụ định kỳ" value={data.routines.owners.toLocaleString("vi-VN")} />
        </div>
        <p className="text-xs text-muted">
          Hạn mức chỉnh ở trang Cấu hình (agent.*). Ngày tính theo giờ Việt Nam. Chạy tự động có trần chi phí riêng nằm trong chi phí chung; câu lệnh tác vụ định kỳ của
          từng người không hiện ở đây.
        </p>
      </section>

      <section aria-labelledby="ai-theo-ngay" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="ai-theo-ngay" className="text-lg font-semibold">
            Lệnh theo ngày
          </h2>
          <div className="flex gap-1" role="group" aria-label="Khoảng thời gian">
            {DAYS.map((d) => (
              <button
                key={d}
                type="button"
                onClick={() => onDays(d)}
                aria-pressed={days === d}
                className={`rounded-xl px-2 py-1 text-sm ${days === d ? "bg-primary text-primary-foreground" : "border border-border-strong"}`}
              >
                {d} ngày
              </button>
            ))}
          </div>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Tile label={`Tổng lệnh (${days} ngày)`} value={total.toLocaleString("vi-VN")} />
          <Tile label="Lệnh lỗi" value={errors.toLocaleString("vi-VN")} alert={errors > 0} />
          <Tile label="Tin nghi tiêm lệnh (chỉ đánh dấu)" value={flagged.toLocaleString("vi-VN")} alert={flagged > 0} />
          <Tile label="Chi phí Claude" value={usd(Math.round(cost * 10_000) / 10_000)} />
        </div>
        <HourBars
          title="Số lệnh mỗi ngày (web + Telegram)"
          unit="lệnh"
          labelOf={dayLabel}
          rangeLabel={`${days} ngày gần nhất`}
          keyHeader="Ngày"
          alertLabel="Ngày có tin nghi tiêm lệnh"
          points={data.days.map((d) => ({ hour: d.day, value: d.web + d.telegram, alert: d.flagged > 0 }))}
        />
        <HourBars
          title="Lượt gọi tool bị từ chối vì thiếu quyền mỗi ngày"
          unit="lượt"
          labelOf={dayLabel}
          rangeLabel={`${days} ngày gần nhất – tổng ${denied.toLocaleString("vi-VN")} lượt`}
          keyHeader="Ngày"
          alertLabel="Ngày có lượt bị từ chối"
          points={data.days.map((d) => ({ hour: d.day, value: d.denied, alert: d.denied > 0 }))}
        />
        <p className="text-xs text-muted">
          Trợ lý chỉ được đưa tool đúng quyền của người hỏi nên số này thường gần 0 (còn lại là việc ngoài phạm vi, ví dụ lớp không dạy). Tăng đột biến thì xem cột
          &quot;Thiếu quyền&quot; ở bảng tool bên dưới.
        </p>
        <div className="grid gap-4 md:grid-cols-2">
          <SimpleTable
            caption="Theo kênh"
            head={["Kênh", "Lệnh"]}
            rows={[
              ["Web", data.days.reduce((s, d) => s + d.web, 0)],
              ["Telegram", data.days.reduce((s, d) => s + d.telegram, 0)],
            ]}
          />
          <SimpleTable
            caption="Theo vai trò (người có nhiều vai trò được tính ở mỗi vai trò)"
            head={["Vai trò", "Lệnh"]}
            rows={data.byRole.map((r) => [ROLE_NAMES[r.role as Role] ?? r.role, r.commands])}
          />
        </div>
      </section>

      <section aria-labelledby="ai-nhom" className="space-y-2">
        <h2 id="ai-nhom" className="text-lg font-semibold">
          Theo nhóm người dùng
        </h2>
        <Table>
          <thead>
            <tr className="border-b border-border text-muted">
              <th className={th}>Nhóm</th>
              <th className={`${th} text-right`}>Lượt gọi Claude</th>
              <th className={`${th} text-right`}>Lỗi</th>
              <th className={`${th} text-right`}>Bị chặn</th>
              <th className={`${th} text-right`}>Tỉ lệ bị chặn</th>
              <th className={`${th} text-right`}>Chi phí ({days} ngày)</th>
              <th className={`${th} text-right`}>Hôm nay / trần</th>
            </tr>
          </thead>
          <tbody>
            {data.groups.map((g) => {
              const asked = g.runs + g.blocked;
              return (
                <tr key={g.group} className="border-b border-border">
                  <td className="py-1 pr-3">{AGENT_USER_GROUP_NAMES[g.group]}</td>
                  <td className="py-1 pr-3 text-right">{g.runs.toLocaleString("vi-VN")}</td>
                  <td className="py-1 pr-3 text-right">{g.errors.toLocaleString("vi-VN")}</td>
                  <td className="py-1 pr-3 text-right">{g.blocked.toLocaleString("vi-VN")}</td>
                  <td className="py-1 pr-3 text-right">{asked ? `${Math.round((g.blocked / asked) * 100)}%` : "–"}</td>
                  <td className="py-1 pr-3 text-right">{usd(g.costUsd)}</td>
                  <td className={`py-1 pr-3 text-right ${g.todayCostUsd >= g.limitUsd ? "font-semibold text-danger" : ""}`}>
                    {usd(g.todayCostUsd)} / {usd(g.limitUsd)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </Table>
        <p className="text-xs text-muted">
          Học sinh (Hỏi bài) và khách trên website (Hỏi nhà trường) có công tắc, hạn mức và trần chi phí riêng, tách khỏi nhân sự. Bị chặn = lượt từ
          chối trước khi gọi Claude (đang tắt, hết lượt, chạm trần, học sinh đang làm trắc nghiệm dở). Không lưu nội dung câu hỏi.
        </p>
      </section>

      <section aria-labelledby="ai-thu-vien" className="space-y-2">
        <h2 id="ai-thu-vien" className="text-lg font-semibold">
          Trợ lý tìm tài liệu ({days} ngày)
        </h2>
        <SimpleTable
          caption="Lượt tìm, đề xuất, tỉ lệ duyệt"
          head={["Chỉ số", "Giá trị"]}
          rows={[
            ["Lượt chạy", data.libraryScout.runs.toLocaleString("vi-VN")],
            ["Chi phí / trần hôm nay", `${usd(data.libraryScout.costUsd)} / ${usd(data.libraryScout.limitUsd)}`],
            ...CANDIDATE_STATUSES.map((s): [string, string] => [`Đề xuất – ${CANDIDATE_STATUS_NAMES[s]}`, String(data.libraryScout.byStatus[s])]),
            ["Tỉ lệ duyệt (đã duyệt / đã xử lý)", data.libraryScout.approvalRate === null ? "–" : `${Math.round(data.libraryScout.approvalRate * 100)}%`],
            ["Ý mô tả bị bỏ vì sai trích dẫn", data.libraryScout.discardedCitations.toLocaleString("vi-VN")],
            // Bước 46: chi phí theo lượt (từ library_scout_runs), mỗi đề xuất được duyệt, tỉ lệ dừng vì hết ngân sách lượt.
            ["Chi phí trung bình mỗi lượt", data.libraryScout.avgRunCostUsd === null ? "–" : usd(data.libraryScout.avgRunCostUsd)],
            ["Chi phí mỗi đề xuất được duyệt", data.libraryScout.costPerApprovedUsd === null ? "–" : usd(data.libraryScout.costPerApprovedUsd)],
            ["Tỉ lệ lượt dừng vì hết ngân sách", data.libraryScout.budgetStopRate === null ? "–" : `${Math.round(data.libraryScout.budgetStopRate * 100)}%`],
          ]}
        />
        <p className="text-xs text-muted">
          Trợ lý chỉ tìm ở nguồn thủ thư cho phép, mọi đề xuất chờ thủ thư/Ban giám hiệu duyệt. Bật/tắt và trần chi phí ở trang Cấu hình.
        </p>
      </section>

      <section aria-labelledby="ai-danh-gia" className="space-y-2">
        <h2 id="ai-danh-gia" className="text-lg font-semibold">
          Đánh giá 👍/👎 ({data.feedback.days} ngày)
        </h2>
        {data.feedback.bySource.length === 0 ? (
          <EmptyState>Chưa có đánh giá nào.</EmptyState>
        ) : (
          <div className="grid gap-4 md:grid-cols-2">
            <SimpleTable
              caption="Tỉ lệ hài lòng theo nguồn"
              head={["Nguồn", "👍", "👎", "Hài lòng"]}
              rows={data.feedback.bySource.map((r) => [AGENT_RUN_SOURCE_NAMES[r.source as AgentRunSource] ?? r.source, r.up, r.down, rate(r.up, r.down)])}
            />
            <SimpleTable
              caption="Theo tool đã dùng trong lượt"
              head={["Tool", "👍", "👎", "Hài lòng"]}
              rows={data.feedback.byTool.map((r) => [r.tool, r.up, r.down, rate(r.up, r.down)])}
            />
            <SimpleTable
              caption="Lý do 👎 nhiều nhất"
              head={["Lý do", "Số lượt"]}
              rows={data.feedback.reasons.map((r) => [AGENT_FEEDBACK_REASON_NAMES[r.reason as AgentFeedbackReason] ?? r.reason, r.count])}
            />
            <SimpleTable
              caption="Lượt 👎 gần đây (để viết thêm ca cho bộ đánh giá agent)"
              head={["Lúc", "Lý do", "Tool"]}
              rows={data.feedback.recentDown.map((r) => [
                formatDateTime(r.at),
                r.reason ? (AGENT_FEEDBACK_REASON_NAMES[r.reason as AgentFeedbackReason] ?? r.reason) : "–",
                r.tools.length ? r.tools.join(", ") : "(không)",
              ])}
            />
          </div>
        )}
        <p className="text-xs text-muted">Chỉ số lượng, tên tool và lý do; câu hỏi và câu trả lời không bao giờ được lưu.</p>
      </section>

      <section aria-labelledby="ai-nguon" className="space-y-2">
        <h2 id="ai-nguon" className="text-lg font-semibold">
          Theo nguồn chạy
        </h2>
        <Table>
          <thead>
            <tr className="border-b border-border text-muted">
              <th className={th}>Nguồn</th>
              <th className={`${th} text-right`}>Lượt gọi Claude</th>
              <th className={`${th} text-right`}>Lỗi</th>
              <th className={`${th} text-right`}>Bỏ qua / gạch đầu dòng</th>
              <th className={`${th} text-right`}>Chi phí</th>
            </tr>
          </thead>
          <tbody>
            {data.sources.map((r) => (
              <tr key={r.source} className="border-b border-border">
                <td className="py-1 pr-3">{AGENT_RUN_SOURCE_NAMES[r.source as AgentRunSource] ?? r.source}</td>
                <td className="py-1 pr-3 text-right">{r.runs.toLocaleString("vi-VN")}</td>
                <td className="py-1 pr-3 text-right">{r.errors.toLocaleString("vi-VN")}</td>
                <td className="py-1 pr-3 text-right">{r.skipped.toLocaleString("vi-VN")}</td>
                <td className="py-1 pr-3 text-right">{usd(r.costUsd)}</td>
              </tr>
            ))}
          </tbody>
        </Table>
        <p className="text-xs text-muted">
          Bản tin sáng gửi dạng gạch đầu dòng khi Trợ lý AI tạm dừng, hết hạn mức hoặc lỗi; chẩn đoán và tác vụ định kỳ bỏ qua lượt đó.
        </p>
      </section>

      <section aria-labelledby="ai-tool" className="space-y-2">
        <h2 id="ai-tool" className="text-lg font-semibold">
          Tool được gọi
        </h2>
        {data.tools.length === 0 ? (
          <EmptyState>Chưa có tool nào được gọi trong khoảng này.</EmptyState>
        ) : (
          <Table>
            <thead>
              <tr className="border-b border-border text-muted">
                <th className={th}>Tool</th>
                <th className={`${th} text-right`}>Lượt gọi</th>
                <th className={`${th} text-right`}>Lỗi</th>
                <th className={`${th} text-right`}>Thiếu quyền</th>
                <th className={`${th} text-right`}>Tỷ lệ lỗi</th>
                <th className={`${th} text-right`}>Tỷ lệ thiếu quyền</th>
                <th className={`${th} text-right`}>Thời gian TB</th>
              </tr>
            </thead>
            <tbody>
              {data.tools.map((t) => (
                <tr key={t.tool} className="border-b border-border">
                  <td className="py-1 pr-3 font-mono text-xs">{t.tool}</td>
                  <td className="py-1 pr-3 text-right">{t.calls.toLocaleString("vi-VN")}</td>
                  <td className="py-1 pr-3 text-right">{t.errors.toLocaleString("vi-VN")}</td>
                  <td className="py-1 pr-3 text-right">{t.denied.toLocaleString("vi-VN")}</td>
                  <td className="py-1 pr-3 text-right">{t.calls ? `${Math.round((t.errors / t.calls) * 100)}%` : "–"}</td>
                  <td className="py-1 pr-3 text-right">{t.calls ? `${Math.round((t.denied / t.calls) * 100)}%` : "–"}</td>
                  <td className="py-1 pr-3 text-right tabular-nums">{t.avgMs === null ? "–" : t.avgMs >= 1000 ? `${(t.avgMs / 1000).toFixed(1)} giây` : `${t.avgMs} ms`}</td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
        <SimpleTable
          caption="Thao tác cần xác nhận 2 bước"
          head={["Trạng thái", "Số lượng"]}
          rows={data.actions.map((a) => [ACTION_STATUS[a.status] ?? a.status, a.count])}
        />
      </section>

      <section aria-labelledby="ai-canh-bao" className="space-y-2">
        <h2 id="ai-canh-bao" className="text-lg font-semibold">
          Cảnh báo về Trợ lý AI
        </h2>
        {data.alerts.length === 0 ? (
          <EmptyState>Chưa có cảnh báo nào.</EmptyState>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.alerts.map((a) => (
              <li key={a.id} className="break-words">
                <span className="text-muted">{formatDateTime(a.openedAt)}</span> · <span className="font-medium">{ALERT_KIND_NAMES[a.kind]}:</span> {a.title}
                {a.detail && <span className="text-muted"> – {a.detail}</span>}
                {!a.resolvedAt && <span className="text-danger"> (đang mở)</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-xs text-muted">Trang này chỉ hiện số lượng và tên tool; nội dung trò chuyện không được lưu hay hiển thị ở đây.</p>
      </section>
    </div>
  );
}

// Công tắc khẩn cấp: mỗi lần đổi đều hỏi xác nhận; đổi xong có ghi nhật ký và báo ADMIN qua Telegram.
function Switches({ switches, reload }: { switches: Record<AgentSwitchKey, boolean>; reload: () => void }) {
  const ask = useConfirm();
  const [busy, setBusy] = useState<AgentSwitchKey | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function toggle(key: AgentSwitchKey) {
    const next = !switches[key];
    const what = SETTING_META[key].label;
    if (!(await ask(`${next ? "BẬT" : "TẮT"}: ${what}?\n\n${SETTING_META[key].description}`))) return;
    setBusy(key);
    setError(null);
    try {
      await setAgentSwitch(key, next);
      reload();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <section aria-labelledby="cong-tac" className="space-y-2 rounded-2xl bg-surface border border-border p-3">
      <h2 id="cong-tac" className="text-lg font-semibold">
        Công tắc khẩn cấp
      </h2>
      {error && <p className={errorClass}>{error}</p>}
      <ul className="space-y-2">
        {AGENT_SWITCH_KEYS.map((key) => {
          const on = switches[key];
          return (
            <li key={key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="font-medium">{SETTING_META[key].label}</p>
                <p className="text-xs text-muted">{SETTING_META[key].description}</p>
              </div>
              <span className={`text-sm font-semibold ${on ? "text-success " : "text-danger"}`}>
                {on ? "✓ Đang bật" : "✕ Đang tắt"}
              </span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => toggle(key)}
                className={`rounded-xl px-3 py-1.5 text-sm disabled:opacity-50 ${on ? "bg-danger text-danger-foreground" : "bg-primary text-primary-foreground"}`}
              >
                {busy === key ? "Đang đổi…" : on ? "Tắt" : "Bật"}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function Tile({ label, value, alert }: { label: string; value: string; alert?: boolean }) {
  return (
    <div className="rounded-2xl bg-surface border border-border p-3">
      <p className="text-sm text-muted">{label}</p>
      <p className={`text-xl font-bold ${alert ? "text-danger " : ""}`}>
        {alert && <span aria-hidden>⚠ </span>}
        {value}
      </p>
    </div>
  );
}

// Mức dùng so với hạn mức: thanh ngang một màu, kèm số và phần trăm bằng chữ.
function Meter({ label, used, limit, text }: { label: string; used: number; limit: number; text: string }) {
  const p = percent(used, limit);
  return (
    <div className="space-y-1 rounded-2xl bg-surface border border-border p-3">
      <p className="text-sm text-muted">{label}</p>
      <p className="text-lg font-bold">{text}</p>
      <div className="h-2 rounded-xl bg-surface-muted" role="meter" aria-valuemin={0} aria-valuemax={100} aria-valuenow={p} aria-label={`${label}: ${p}%`}>
        <div className={`h-2 rounded-xl ${p >= 90 ? "bg-[#d03b3b]" : "bg-[#2a78d6] dark:bg-[#3987e5]"}`} style={{ width: `${p}%` }} />
      </div>
      <p className="text-xs text-muted">
        {p >= 90 && <span aria-hidden>⚠ </span>}
        {p}% hạn mức
      </p>
    </div>
  );
}

function SimpleTable({ caption, head, rows }: { caption: string; head: string[]; rows: (string | number)[][] }) {
  return (
    <Table maxHeight="none" label={caption}>
      <caption className="px-3 pt-2 text-left text-sm font-medium">{caption}</caption>
      <thead>
        <tr className="border-b border-border text-muted">
          {head.map((h, i) => (
            <th key={h} className={i === 0 ? th : `${th} text-right`}>
              {h}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.length === 0 ? (
          <tr>
            <td colSpan={head.length} className="py-1 text-muted">
              Chưa có số liệu.
            </td>
          </tr>
        ) : (
          rows.map((row, r) => (
            <tr key={r} className="border-b border-border">
              {row.map((v, i) => (
                <td key={i} className={i === 0 ? "py-1 pr-3" : "py-1 pr-3 text-right"}>
                  {typeof v === "number" ? v.toLocaleString("vi-VN") : v}
                </td>
              ))}
            </tr>
          ))
        )}
      </tbody>
    </Table>
  );
}

const rate = (up: number, down: number) => (up + down ? `${Math.round((up / (up + down)) * 100)}%` : "–");
