"use client";

import type { AccountSlipDto } from "@pvh/shared";
import { useState } from "react";
import { Button, useConfirm, useToast } from "@/shared/ui";
import { issueClassCodes } from "../api/roster-api";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Bước 48 – In phiếu kích hoạt cả lớp (Quản trị, BGH, chủ nhiệm đúng lớp): chỉ học sinh đang học còn chờ kích hoạt nhận mã mới.
export function ClassSlipsButton({
  classId,
  className,
  pendingCount,
  onIssued,
}: {
  classId: string;
  className: string;
  pendingCount: number;
  onIssued: (slips: AccountSlipDto[]) => void;
}) {
  const ask = useConfirm();
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function issue() {
    const ok = await ask({
      title: `In phiếu kích hoạt lớp ${className}?`,
      message: `${pendingCount} em chờ kích hoạt sẽ nhận mã mới; mã cũ chưa dùng của các em hết hiệu lực. Em đã kích hoạt không bị ảnh hưởng.`,
      confirmLabel: "Cấp mã và in phiếu",
    });
    if (!ok) return;
    setBusy(true);
    try {
      const slips = await issueClassCodes(classId);
      onIssued(slips);
      toast.success(`Đã cấp ${slips.length} mã kích hoạt cho lớp ${className}`);
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button variant="secondary" size="sm" disabled={busy || pendingCount === 0} onClick={() => void issue()}>
        {busy ? "Đang cấp mã…" : "In phiếu kích hoạt"}
      </Button>
      {pendingCount === 0 && <span className="text-xs text-muted">Không còn em nào chờ kích hoạt.</span>}
    </div>
  );
}
