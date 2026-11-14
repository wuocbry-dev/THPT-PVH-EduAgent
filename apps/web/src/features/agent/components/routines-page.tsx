"use client";

import { DELIVERY_CHANNEL_NAMES, ROUTINE_MAX_FAILURES, type RoutineDto } from "@pvh/shared";
import { CalendarClock } from "lucide-react";
import { useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { Badge, Button, DataState, PageHeader, Section, useConfirm, useToast } from "@/shared/ui";
import { deleteRoutine, listRoutines, runRoutineNow, setRoutineEnabled } from "../api/proactive-api";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Bước 38: "Tác vụ tự động của tôi" (mọi cổng nhân sự). Chỉ tác vụ của chính mình; tạo mới bằng cách nhắn Trợ lý AI
// (web hoặc Telegram) rồi bấm Xác nhận. Tác vụ chỉ xem và tổng hợp dữ liệu, không tạo hay sửa gì.
export function RoutinesPage() {
  const { data, error, reload } = useData(listRoutines, null);
  return (
    <div className="space-y-8">
      <PageHeader
        title="Tác vụ tự động"
        description="Việc Trợ lý AI tự làm theo lịch cho riêng bạn, ví dụ tổng hợp tiến độ việc đã giao mỗi thứ Sáu. Tác vụ chỉ xem và tổng hợp, không tạo hay sửa dữ liệu."
      />
      <Section
        title="Tác vụ của tôi"
        description={
          data ? `Đang có ${data.items.length}/${data.limit} tác vụ. Lỗi ${ROUTINE_MAX_FAILURES} lần liên tiếp thì tác vụ tự tắt và báo bạn.` : undefined
        }
      >
        <DataState
          loading={!data && !error}
          error={error}
          onRetry={reload}
          empty={data?.items.length === 0}
          emptyIcon={CalendarClock}
          emptyTitle="Chưa có tác vụ tự động"
          emptyText={'Nhắn Trợ lý AI (trên web hoặc Telegram), ví dụ: "Mỗi thứ Sáu 16:00 tổng hợp tiến độ việc tôi giao gửi tôi", rồi bấm Xác nhận.'}
          hasData={!!data}
        >
          <ul className="divide-y divide-border">
            {data?.items.map((r) => (
              <RoutineRow key={r.id} routine={r} onChanged={reload} />
            ))}
          </ul>
        </DataState>
      </Section>
    </div>
  );
}

function RoutineRow({ routine: r, onChanged }: { routine: RoutineDto; onChanged: () => void }) {
  const ask = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState<"run" | "toggle" | "delete" | null>(null);

  async function act(kind: "run" | "toggle" | "delete") {
    if (kind === "delete" && !(await ask({ title: `Xoá tác vụ "${r.title}"?`, message: "Tác vụ sẽ không chạy nữa và không khôi phục được.", tone: "danger", confirmLabel: "Xoá" }))) return;
    setBusy(kind);
    try {
      if (kind === "run") {
        const res = await runRoutineNow(r.id);
        if (res.ok) toast.success(res.message);
        else toast.error(res.message);
      } else if (kind === "toggle") {
        await setRoutineEnabled(r.id, !r.enabled);
        toast.success(r.enabled ? "Đã tạm dừng tác vụ" : "Đã bật lại tác vụ");
      } else {
        await deleteRoutine(r.id);
        toast.success("Đã xoá tác vụ");
      }
      onChanged();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(null);
    }
  }

  return (
    <li className="flex flex-col gap-3 py-4 sm:flex-row sm:items-start sm:justify-between">
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <h3 className="font-medium text-foreground">{r.title}</h3>
          <Badge tone={r.enabled ? "success" : "neutral"}>{r.enabled ? "Đang bật" : "Tạm dừng"}</Badge>
          {r.lastOk === false && r.failCount > 0 && <Badge tone="danger">Lỗi {r.failCount} lần liên tiếp</Badge>}
        </div>
        <p className="text-sm">{r.prompt}</p>
        <p className="text-sm text-muted">
          {r.scheduleText} · Nhận ở: {DELIVERY_CHANNEL_NAMES[r.channel]}
          {r.lastRunAt && ` · Chạy gần nhất: ${formatDateTime(r.lastRunAt)}${r.lastOk === null ? "" : r.lastOk ? " (xong)" : " (lỗi)"}`}
        </p>
        {r.disabledReason && <p className="text-sm text-danger">{r.disabledReason}</p>}
      </div>
      <div className="flex shrink-0 flex-wrap gap-2">
        <Button size="sm" variant="secondary" onClick={() => act("run")} loading={busy === "run"} disabled={busy !== null}>
          Chạy thử ngay
        </Button>
        <Button size="sm" variant="secondary" onClick={() => act("toggle")} loading={busy === "toggle"} disabled={busy !== null}>
          {r.enabled ? "Tạm dừng" : "Bật lại"}
        </Button>
        <Button size="sm" variant="danger" onClick={() => act("delete")} loading={busy === "delete"} disabled={busy !== null}>
          Xoá
        </Button>
      </div>
    </li>
  );
}
