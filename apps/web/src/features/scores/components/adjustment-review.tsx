"use client";

import { SCORE_ADJUSTMENT_STATUS_NAMES, SCORE_ADJUSTMENT_STATUSES, type ScoreAdjustmentStatus } from "@pvh/shared";
import { useState } from "react";
import { errorText, useData } from "@/shared/lib/use-data";
import { approveAdjustment, listAdjustments, rejectAdjustment } from "../api/scores-api";
import { AdjustmentList } from "./adjustment-list";
import { AdjustmentReopenPanel } from "./adjustment-reopen";
import { Button, errorClass, ErrorState, Select, useConfirm, usePrompt } from "@/shared/ui";

// Cổng BGH: duyệt hoặc từ chối (bắt buộc lý do) đề nghị điều chỉnh điểm sau hạn. Duyệt thì điểm mới được ghi kèm lịch sử
// (người đề nghị, người duyệt, lý do); nếu điểm đã đổi sau khi gửi đề nghị thì hệ thống từ chối áp dụng.
export function AdjustmentReview() {
  const ask = useConfirm();
  const promptFor = usePrompt();
  const [status, setStatus] = useState<ScoreAdjustmentStatus | "">("PENDING");
  const list = useData(listAdjustments, status);
  const [error, setError] = useState<string | null>(null);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <div className="space-y-4">
      <label className="block space-y-1 text-sm">
        <span>Trạng thái</span>
        <Select value={status} onChange={(e) => setStatus(e.target.value as ScoreAdjustmentStatus | "")} className="w-auto">
          <option value="">Tất cả</option>
          {SCORE_ADJUSTMENT_STATUSES.map((s) => (
            <option key={s} value={s}>
              {SCORE_ADJUSTMENT_STATUS_NAMES[s]}
            </option>
          ))}
        </Select>
      </label>
      {error && <p className={errorClass}>{error}</p>}
      {list.error && <ErrorState message={list.error} onRetry={list.reload} />}
      {list.data && (
        <AdjustmentList
          items={list.data}
          actions={(a) =>
            a.status === "PENDING" ? (
              <>
                <Button
                  
                  variant="secondary" size="sm"
                  onClick={async () => {
                    if (!(await ask(`Duyệt điều chỉnh điểm của ${a.studentName} (${a.assessmentCode})?`))) return;
                    void run(() => approveAdjustment(a.id));
                  }}
                >
                  Duyệt
                </Button>
                <Button
                  
                  variant="secondary" size="sm"
                  onClick={async () => {
                    const note = await promptFor({ title: "Từ chối đề nghị điều chỉnh", label: "Lý do từ chối", hint: "Giáo viên gửi đề nghị sẽ thấy lý do này.", kind: "textarea", required: true, confirmLabel: "Từ chối", tone: "danger" });
                    if (note) void run(() => rejectAdjustment(a.id, note));
                  }}
                >
                  Từ chối
                </Button>
              </>
            ) : null
          }
        />
      )}
      <AdjustmentReopenPanel />
    </div>
  );
}
