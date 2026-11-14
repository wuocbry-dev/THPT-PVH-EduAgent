"use client";

import { PLAN_STEP_KIND_NAMES, type AgentActionDto, type AgentPlanStepDto, type PlanStepStatus } from "@pvh/shared";
import { useEffect, useState } from "react";
import { cancelAction, confirmAction } from "../api/agent-actions-api";
import { Badge, Button, Checkbox } from "@/shared/ui";

const STATUS: Record<PlanStepStatus, { label: string; tone: "success" | "danger" | "neutral" | "warning" }> = {
  PENDING: { label: "Chờ", tone: "neutral" },
  DONE: { label: "Đã xong", tone: "success" },
  FAILED: { label: "Lỗi", tone: "danger" },
  SKIPPED: { label: "Bỏ qua", tone: "neutral" },
  NOT_RUN: { label: "Chưa chạy", tone: "warning" },
};

function countdown(ms: number) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

// Liên kết do máy chủ dựng (trang quản lý trên web); chỉ mở khi là http(s) để chắc chắn không chạy mã.
const safeLink = (link: string | null) => (link && /^https?:\/\//.test(link) ? link : null);

// Bước 39: thẻ kế hoạch nhiều bước do Trợ lý AI đề xuất. Mỗi bước ghi rõ đối tượng, số người nhận, giờ, tiêu đề; bỏ chọn
// được từng bước rồi bấm "Thực hiện" một lần. Sau khi chạy, mỗi bước hiện kết quả và liên kết tới thứ đã tạo.
export function PlanCard({ initial }: { initial: AgentActionDto }) {
  const [action, setAction] = useState(initial);
  const [selected, setSelected] = useState(() => new Set((initial.steps ?? []).filter((s) => s.selected).map((s) => s.position)));
  const [now, setNow] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const waiting = action.status === "PENDING";

  useEffect(() => {
    if (!waiting) return;
    const tick = () => setNow(Date.now());
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [waiting]);

  const remaining = new Date(action.expiresAt).getTime() - now;
  const expired = waiting && now > 0 && remaining <= 0;
  const steps = action.steps ?? [];

  async function run(act: () => Promise<AgentActionDto>) {
    setPending(true);
    setError(null);
    try {
      setAction(await act());
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  function toggle(position: number) {
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(position)) next.delete(position);
      else next.add(position);
      return next;
    });
  }

  return (
    <div className="space-y-3 rounded-xl border border-warning/40 bg-warning-soft p-3 text-sm">
      <p className="font-medium">{waiting && !expired ? "Cần xác nhận: " : ""}{action.description}</p>
      {waiting && !expired && (
        <p className="text-xs text-muted">
          Đọc kỹ từng bước (đối tượng, số người nhận, giờ gửi) và bỏ chọn bước không muốn làm. Còn hiệu lực{" "}
          <span className="tabular-nums">{now > 0 ? countdown(remaining) : "10:00"}</span>
        </p>
      )}
      <ol className="space-y-2">
        {steps.map((s) => (
          <PlanStep key={s.position} step={s} editable={waiting && !expired && !pending} checked={selected.has(s.position)} onToggle={() => toggle(s.position)} />
        ))}
      </ol>
      {waiting && !expired && (
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => run(() => confirmAction(action.id, [...selected].sort((a, b) => a - b)))} loading={pending} disabled={selected.size === 0} size="sm">
            Thực hiện ({selected.size} bước)
          </Button>
          <Button onClick={() => run(() => cancelAction(action.id))} disabled={pending} variant="secondary" size="sm">
            Huỷ
          </Button>
        </div>
      )}
      {expired && <p className="text-muted">⌛ Đã hết hạn, chưa thực hiện bước nào.</p>}
      {action.status === "CANCELLED" && <p className="text-muted">❌ Đã huỷ kế hoạch.</p>}
      {action.status === "EXPIRED" && <p className="text-muted">⌛ Đã hết hạn, chưa thực hiện bước nào.</p>}
      {action.status === "RUNNING" && <p className="text-muted">⏳ Kế hoạch đang chạy…</p>}
      {action.status === "FAILED" && (
        <p className="text-danger">Kế hoạch dừng ở bước lỗi; các bước sau không chạy. Những thứ đã tạo vẫn giữ nguyên, bạn có thể sửa hoặc xoá theo liên kết.</p>
      )}
      {action.status === "DONE" && <p className="text-success">Đã thực hiện xong kế hoạch.</p>}
      {error && <p className="text-danger">{error}</p>}
    </div>
  );
}

function PlanStep({ step, editable, checked, onToggle }: { step: AgentPlanStepDto; editable: boolean; checked: boolean; onToggle: () => void }) {
  const link = safeLink(step.link);
  const label = (
    <span className="whitespace-pre-line">
      <span className="font-medium">
        {step.position}. {PLAN_STEP_KIND_NAMES[step.kind]}:{" "}
      </span>
      {step.description}
    </span>
  );
  if (editable) return <li><Checkbox checked={checked} onChange={onToggle} label={label} /></li>;
  const status = STATUS[step.status];
  return (
    <li className="space-y-1 rounded-lg border border-border bg-surface p-2">
      <div className="flex items-start justify-between gap-2">
        {label}
        {step.status !== "PENDING" && <Badge tone={status.tone}>{status.label}</Badge>}
      </div>
      {step.resultMessage && step.status !== "PENDING" && <p className={step.status === "FAILED" ? "text-danger" : "text-muted"}>{step.resultMessage}</p>}
      {link && step.status === "DONE" && (
        <a href={link} target="_blank" rel="noreferrer" className="underline">
          Mở trang quản lý
        </a>
      )}
    </li>
  );
}
