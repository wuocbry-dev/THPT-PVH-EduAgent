"use client";

import { formatScore, parseScore, parseVerdict, SCORE_REASON_MAX, SCORE_STATUS_NAMES, SCORE_VERDICT_NAMES, type GradebookDto } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { errorText } from "@/shared/lib/use-data";
import { createAdjustment } from "../api/scores-api";
import { Button, errorClass, Input, Select, Textarea } from "@/shared/ui";

export interface AdjustmentTarget {
  gradebook: GradebookDto;
  row: GradebookDto["rows"][number];
  columnIndex: number;
}

// Đề nghị điều chỉnh một điểm đã khoá (quá hạn hoặc khoá sổ): điểm mới (hoặc vắng có lý do) + lý do bắt buộc; BGH duyệt.
export function AdjustmentForm({ target, onDone, onCancel }: { target: AdjustmentTarget; onDone: () => void; onCancel: () => void }) {
  const { gradebook: g, row, columnIndex } = target;
  const column = g.columns[columnIndex]!;
  const cell = row.cells[columnIndex]!;
  const comment = g.gradingType === "COMMENT";
  const [absent, setAbsent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const value = String(data.get("value") ?? "").trim();
    if (!absent) {
      const parsed = comment ? parseVerdict(value) : parseScore(value);
      if (!parsed.ok) return setError(parsed.error);
    }
    setBusy(true);
    setError(null);
    try {
      await createAdjustment({
        assessmentId: column.assessmentId,
        classId: g.classId,
        studentId: row.studentId,
        value: absent || value === "" ? null : value,
        status: absent ? "ABSENT" : "GRADED",
        note: String(data.get("note") ?? "").trim() || null,
        reason: String(data.get("reason") ?? "").trim(),
      });
      onDone();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const graded = cell.verdict ? SCORE_VERDICT_NAMES[cell.verdict] : formatScore(cell.value);
  const current = cell.status === "GRADED" ? graded : cell.status ? SCORE_STATUS_NAMES[cell.status] : "chưa có";
  return (
    <form onSubmit={onSubmit} className="max-w-xl space-y-3 rounded-xl border border-warning/40 p-3" aria-label="Đề nghị điều chỉnh điểm">
      <p className="text-sm">
        Đề nghị điều chỉnh điểm của <strong>{row.fullName}</strong> ({row.studentCode}), đợt <span className="font-mono">{column.code}</span>.
        Điểm hiện tại: <strong>{current}</strong>.
      </p>
      {cell.pendingAdjustmentId && <p className="text-sm text-warning">Học sinh này đã có một đề nghị đang chờ duyệt.</p>}
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={absent} onChange={(e) => setAbsent(e.target.checked)} />
        Học sinh vắng có lý do (để trống {comment ? "kết quả" : "điểm"})
      </label>
      {!absent &&
        (comment ? (
          <label className="block space-y-1 text-sm">
            <span>Kết quả mới</span>
            <Select name="value" defaultValue="" className="w-48">
              <option value="">— Xoá kết quả —</option>
              <option value="PASS">{SCORE_VERDICT_NAMES.PASS}</option>
              <option value="FAIL">{SCORE_VERDICT_NAMES.FAIL}</option>
            </Select>
          </label>
        ) : (
          <label className="block space-y-1 text-sm">
            <span>Điểm mới (để trống = xoá điểm)</span>
            <Input name="value" inputMode="decimal" className="w-32" placeholder="vd. 8,5" />
          </label>
        ))}
      <label className="block space-y-1 text-sm">
        <span>{absent ? "Lý do vắng" : "Ghi chú cho ô điểm (tuỳ chọn)"}</span>
        <Input name="note" maxLength={200} required={absent} />
      </label>
      <label className="block space-y-1 text-sm">
        <span>Lý do điều chỉnh (bắt buộc, Ban giám hiệu sẽ xem)</span>
        <Textarea name="reason" required minLength={5} maxLength={SCORE_REASON_MAX} rows={3} />
      </label>
      {error && <p className={errorClass}>{error}</p>}
      <div className="flex gap-2">
        <Button type="submit" disabled={busy} variant="secondary" size="sm">
          {busy ? "Đang gửi…" : "Gửi đề nghị"}
        </Button>
        <Button onClick={onCancel} variant="secondary" size="sm">
          Huỷ
        </Button>
      </div>
    </form>
  );
}
