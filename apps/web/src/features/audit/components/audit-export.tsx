"use client";

import { AUDIT_EXPORT_MAX_DAYS, RETENTION_NOTE } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { vnToday } from "@/shared/lib/format";
import { errorText } from "@/shared/lib/use-data";
import { exportAuditLogs } from "../api/audit-api";
import { Button, DateInput, errorClass, usePrompt, useToast } from "@/shared/ui";

// Bước 37 – xuất nhật ký theo khoảng ngày ra CSV (trước khi job lưu giữ xoá nhật ký cũ). Máy chủ đòi quyền setting:manage
// và nhập lại mật khẩu; mỗi lần tối đa một năm; mọi ô đã chống chèn công thức.
export function AuditExport() {
  const promptFor = usePrompt();
  const toast = useToast();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const from = String(data.get("from") ?? "");
    // Bỏ trống "Đến ngày" = hôm nay (tính lúc bấm, không lúc vẽ trang).
    const to = String(data.get("to") ?? "") || vnToday();
    if (!from) return setError("Chọn ngày bắt đầu");
    const password = await promptFor({
      title: "Nhập lại mật khẩu để xuất nhật ký",
      message: "Tệp CSV chứa toàn bộ nhật ký trong khoảng đã chọn. Chỉ lưu ở nơi an toàn.",
      kind: "password",
      confirmLabel: "Xuất CSV",
    });
    if (!password) return;
    setBusy(true);
    setError(null);
    try {
      // Hết ngày kết thúc (giờ Việt Nam).
      await exportAuditLogs(`${from}T00:00:00+07:00`, `${to}T23:59:59.999+07:00`, password);
      toast.success("Đã tạo tệp nhật ký");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-2 rounded-2xl border border-border p-4" aria-label="Xuất nhật ký">
      <h2 className="font-semibold">Xuất nhật ký ra CSV</h2>
      <p className="text-sm text-muted">
        Mỗi lần tối đa {AUDIT_EXPORT_MAX_DAYS} ngày, cần nhập lại mật khẩu. {RETENTION_NOTE}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-xs">
          <span className="block">Từ ngày</span>
          <DateInput name="from" className="w-auto" />
        </label>
        <label className="space-y-1 text-xs">
          <span className="block">Đến ngày (trống = hôm nay)</span>
          <DateInput name="to" className="w-auto" />
        </label>
        <Button type="submit" variant="secondary" disabled={busy}>
          {busy ? "Đang tạo tệp…" : "Xuất CSV"}
        </Button>
      </div>
      {error && <p className={errorClass}>{error}</p>}
    </form>
  );
}
