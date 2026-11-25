"use client";

import type { RosterKind, RosterPreviewDto, RosterRowStatus } from "@pvh/shared";
import { useState } from "react";
import { Button, Table } from "@/shared/ui";

const STATUS_LABEL: Record<RosterRowStatus, string> = { ok: "Hợp lệ", skip: "Bỏ qua", error: "Lỗi" };
const STATUS_CLASS: Record<RosterRowStatus, string> = {
  ok: "",
  skip: "bg-warning-soft",
  error: "bg-danger-soft",
};

// Bảng xem trước file danh sách (bước 14) + nút xác nhận; dùng chung cho Nhập danh sách cả trường và Thêm học sinh theo lớp (bước 48).
export function RosterPreview({
  preview,
  kind,
  pending,
  onConfirm,
}: {
  preview: RosterPreviewDto;
  kind: RosterKind;
  pending: boolean;
  onConfirm: () => void;
}) {
  const [onlyProblems, setOnlyProblems] = useState(false);
  const rows = preview.rows.filter((r) => !onlyProblems || r.status !== "ok");
  return (
    <section className="space-y-3" aria-label="Xem trước">
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span>
          Tổng <strong>{preview.total}</strong> dòng
        </span>
        <span className="text-success">
          Hợp lệ <strong>{preview.ok}</strong>
        </span>
        <span>
          Bỏ qua (đã có) <strong>{preview.skipped}</strong>
        </span>
        <span className={preview.errors > 0 ? "text-danger" : ""}>
          Lỗi <strong>{preview.errors}</strong>
        </span>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={onlyProblems} onChange={(e) => setOnlyProblems(e.target.checked)} />
          Chỉ hiện dòng lỗi/bỏ qua
        </label>
      </div>
      <Table maxHeight="28rem" stickyFirstColumn>
        <thead className="border-b border-border">
          <tr>
            <th className="py-2 pr-3">Dòng</th>
            <th className="py-2 pr-3">Kết quả</th>
            <th className="py-2 pr-3">Mã</th>
            <th className="py-2 pr-3">Họ tên</th>
            <th className="py-2 pr-3">{kind === "STUDENT" ? "Lớp" : "Chủ nhiệm"}</th>
            <th className="py-2 pr-3">Email</th>
            <th className="py-2">Ghi chú</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((r) => (
            <tr key={r.row} className={STATUS_CLASS[r.status]}>
              <td className="py-1 pr-3">{r.row}</td>
              <td className="py-1 pr-3">{STATUS_LABEL[r.status]}</td>
              <td className="py-1 pr-3 font-mono">{r.code}</td>
              <td className="py-1 pr-3">{r.fullName}</td>
              <td className="py-1 pr-3">{r.className ?? ""}</td>
              <td className="py-1 pr-3 break-all">{r.email ?? ""}</td>
              <td className="py-1">{r.messages.join("; ")}</td>
            </tr>
          ))}
        </tbody>
      </Table>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onConfirm} disabled={pending || preview.ok === 0}>
          {pending ? "Đang tạo tài khoản…" : `Xác nhận tạo ${preview.ok} tài khoản`}
        </Button>
        {preview.errors + preview.skipped > 0 && (
          <span className="text-sm text-muted">Các dòng lỗi và dòng bỏ qua sẽ không được tạo.</span>
        )}
      </div>
    </section>
  );
}
