"use client";

import { useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Button, DataState, EmptyState, errorClass, Input, Section, Select, Table, Textarea, useToast } from "@/shared/ui";
import { getScoreContext, listAdjustmentReopens, listYearClasses, reopenAdjustments } from "../api/scores-api";

const loadClasses = (schoolYearId: string) => (schoolYearId ? listYearClasses(schoolYearId) : Promise.resolve([]));

// Bước 35: năm học đã kết thúc chỉ đọc. Muốn sửa điểm năm cũ (hiếm), BGH mở lại cho từng lớp có lý do và hạn 1–30 ngày;
// trong hạn, giáo viên đã dạy lớp gửi đề nghị điều chỉnh như thường, BGH duyệt ở danh sách trên, bản tổng kết tự tính lại.
export function AdjustmentReopenPanel() {
  const ctx = useData(getScoreContext, "");
  const reopens = useData(listAdjustmentReopens, undefined);
  const closedYears = (ctx.data?.years ?? []).filter((y) => y.closed);
  const [yearId, setYearId] = useState("");
  const year = yearId || closedYears[0]?.id || "";
  const classes = useData(loadClasses, year);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const toast = useToast();

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    setError(null);
    setBusy(true);
    try {
      const r = await reopenAdjustments({ classId: String(data.get("classId")), reason: String(data.get("reason")).trim(), days: Number(data.get("days")) });
      form.reset();
      reopens.reload();
      toast.success(`Đã mở lại điều chỉnh điểm lớp ${r.className} (${r.schoolYearName}) đến ${formatDateTime(r.until)}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Mở lại điều chỉnh điểm năm học đã kết thúc"
      description="Năm học cũ chỉ xem được. Khi cần sửa điểm năm cũ, mở lại cho từng lớp: giáo viên đã dạy lớp gửi đề nghị điều chỉnh, Ban giám hiệu duyệt ở danh sách trên."
    >
      <DataState loading={!ctx.data && !ctx.error} error={ctx.error} onRetry={ctx.reload} hasData={!!ctx.data}>
        {closedYears.length === 0 ? (
          <EmptyState title="Chưa có năm học nào đã kết thúc">Mục này dùng sau khi chuyển năm học.</EmptyState>
        ) : (
          <form onSubmit={onSubmit} className="flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className="block">Năm học</span>
              <Select value={year} onChange={(e) => setYearId(e.target.value)} className="w-auto">
                {closedYears.map((y) => (
                  <option key={y.id} value={y.id}>
                    {y.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block">Lớp</span>
              <Select name="classId" required className="w-auto" disabled={!classes.data?.length}>
                {(classes.data ?? []).map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </Select>
            </label>
            <label className="space-y-1 text-sm">
              <span className="block">Số ngày (1–30)</span>
              <Input name="days" type="number" min={1} max={30} defaultValue={7} required className="w-24" />
            </label>
            <label className="min-w-64 flex-1 space-y-1 text-sm">
              <span className="block">Lý do</span>
              <Textarea name="reason" required minLength={5} maxLength={300} rows={2} />
            </label>
            <Button type="submit" variant="secondary" disabled={busy}>
              Mở lại cho lớp
            </Button>
          </form>
        )}
      </DataState>
      {error && <p className={errorClass}>{error}</p>}
      {reopens.data && reopens.data.length > 0 && (
        <Table dense label="Lớp đang được mở lại">
          <thead className="border-b border-border">
            <tr>
              <th className="px-2 py-2">Lớp</th>
              <th className="px-2 py-2">Năm học</th>
              <th className="px-2 py-2">Đến</th>
              <th className="px-2 py-2">Lý do</th>
              <th className="px-2 py-2">Người mở</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {reopens.data.map((r) => (
              <tr key={r.id}>
                <td className="px-2 py-1.5">{r.className}</td>
                <td className="px-2 py-1.5">{r.schoolYearName}</td>
                <td className="px-2 py-1.5 whitespace-nowrap">{formatDateTime(r.until)}</td>
                <td className="px-2 py-1.5">{r.reason}</td>
                <td className="px-2 py-1.5">{r.openedByName}</td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Section>
  );
}
