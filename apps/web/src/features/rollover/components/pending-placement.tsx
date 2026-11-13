"use client";

import { ROLLOVER_GROUP_NAMES, YEAR_OUTCOME_NAMES, type RolloverPendingDto, type RolloverPendingStudentDto } from "@pvh/shared";
import { useState } from "react";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Button, Checkbox, DataState, EmptyState, errorClass, Input, Section, Select, Table, useConfirm, useToast } from "@/shared/ui";
import { getPendingPlacement, placePending } from "../api/rollover-api";
import { ElectivesText } from "./rollover-parts";

type Choice = { on: boolean; target: string; note: string }; // target: id lớp năm mới | "GRADUATE" | ""

const initial = (s: RolloverPendingStudentDto): Choice => ({
  on: false,
  target: s.group === "GRADUATE" ? "GRADUATE" : (s.suggestedClassId ?? ""),
  note: "",
});

// Sau khi chuyển năm học: em chờ kiểm tra lại / rèn luyện hè được xếp lớp khi đã có kết quả (BGH nhập ở Tổng kết và xếp
// loại). Gợi ý lớp theo kết quả mới; BGH chọn từng em rồi xếp. Lớp 12 đạt thì ra trường.
export function PendingPlacement({ onChanged }: { onChanged?: () => void }) {
  const pending = useData(getPendingPlacement, undefined);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [lowOnly, setLowOnly] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ask = useConfirm();
  const toast = useToast();
  const data: RolloverPendingDto | null = pending.data;
  const choice = (s: RolloverPendingStudentDto) => choices[s.studentId] ?? initial(s);
  const set = (s: RolloverPendingStudentDto, patch: Partial<Choice>) => setChoices((c) => ({ ...c, [s.studentId]: { ...choice(s), ...patch } }));

  async function onPlace() {
    if (!data) return;
    const picked = data.students.filter((s) => choice(s).on);
    if (picked.some((s) => !choice(s).target)) {
      setError("Có em đã chọn nhưng chưa chọn lớp");
      return;
    }
    const ok = await ask({
      title: `Xếp lớp cho ${picked.length} học sinh?`,
      message: "Các em được đưa vào lớp đã chọn ở năm học mới (hoặc ra trường) và nhận thông báo kèm tên lớp.",
      confirmLabel: "Xếp lớp",
    });
    if (!ok) return;
    setError(null);
    setBusy(true);
    try {
      const res = await placePending({
        items: picked.map((s) => {
          const c = choice(s);
          return c.target === "GRADUATE"
            ? { studentId: s.studentId, action: "GRADUATE" as const, classId: null, note: c.note.trim() || null }
            : { studentId: s.studentId, action: "CLASS" as const, classId: c.target, note: c.note.trim() || null };
        }),
      });
      setChoices({});
      pending.reload();
      onChanged?.();
      toast.success(`Đã xếp lớp ${res.placed} em${res.graduated ? `, ${res.graduated} em ra trường` : ""}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const rows = (data?.students ?? []).filter((s) => !lowOnly || s.lowElectives > 0);
  return (
    <Section
      title="Học sinh chờ xếp lớp"
      description={`Em chờ kiểm tra lại hoặc rèn luyện hè. Nhập kết quả sau hè ở mục Tổng kết và xếp loại (năm học ${data?.fromYearName ?? "cũ"}), rồi xếp lớp ở đây.`}
    >
      <DataState loading={!data && !pending.error} error={pending.error} onRetry={pending.reload} hasData={!!data}>
        {data && data.students.length === 0 ? (
          <EmptyState title="Không còn em nào chờ xếp lớp">Mọi học sinh của năm học trước đã có lớp, ra trường hoặc không đưa sang.</EmptyState>
        ) : (
          data && (
            <div className="space-y-3">
              <Checkbox
                label={`Chỉ em có môn lựa chọn ĐTB dưới ${String(data.electiveBelow).replace(".", ",")}`}
                checked={lowOnly}
                onChange={(e) => setLowOnly(e.target.checked)}
              />
              <Table dense stickyFirstColumn label="Học sinh chờ xếp lớp">
                <thead className="border-b border-border">
                  <tr>
                    <th className="px-2 py-2">Chọn</th>
                    <th className="px-2 py-2">Học sinh</th>
                    <th className="px-2 py-2">Lớp năm trước</th>
                    <th className="px-2 py-2">Kết quả hiện tại</th>
                    <th className="px-2 py-2">Môn lựa chọn</th>
                    <th className="px-2 py-2">Lớp năm {data.toYearName}</th>
                    <th className="px-2 py-2">Ghi chú</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((s) => {
                    const c = choice(s);
                    return (
                      <tr key={s.studentId}>
                        <td className="px-2 py-1">
                          <input type="checkbox" className="size-4" aria-label={`Chọn ${s.fullName}`} checked={c.on} onChange={(e) => set(s, { on: e.target.checked })} />
                        </td>
                        <td className="px-2 py-1 whitespace-nowrap">
                          {s.fullName} <span className="font-mono text-xs text-muted">{s.studentCode}</span>
                        </td>
                        <td className="px-2 py-1">{s.fromClassName}</td>
                        <td className="px-2 py-1 whitespace-nowrap">
                          {s.outcome ? YEAR_OUTCOME_NAMES[s.outcome] : "Chưa có"} · {ROLLOVER_GROUP_NAMES[s.group]}
                        </td>
                        <td className="px-2 py-1">
                          <ElectivesText electives={s.electives} below={data.electiveBelow} />
                        </td>
                        <td className="px-2 py-1">
                          <Select dense aria-label={`Lớp năm mới của ${s.fullName}`} value={c.target} onChange={(e) => set(s, { target: e.target.value, on: true })} className="w-40">
                            <option value="">— Chọn lớp —</option>
                            {data.classes.map((k) => (
                              <option key={k.id} value={k.id}>
                                {k.name} (khối {k.gradeLevel})
                              </option>
                            ))}
                            {s.gradeLevel === 12 && <option value="GRADUATE">Ra trường</option>}
                          </Select>
                        </td>
                        <td className="px-2 py-1">
                          <Input dense aria-label={`Ghi chú cho ${s.fullName}`} value={c.note} maxLength={300} onChange={(e) => set(s, { note: e.target.value })} className="w-48" />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
              {data.students.some((s) => s.outcome && s.group === "PENDING") && (
                <Alert tone="info">Em còn ở nhóm “Chờ xếp lớp” là em chưa có kết quả sau hè; vẫn xếp tay được nếu cần.</Alert>
              )}
              {error && <p className={errorClass}>{error}</p>}
              <Button onClick={() => void onPlace()} disabled={busy || !data.students.some((s) => choice(s).on)}>
                Xếp lớp các em đã chọn
              </Button>
            </div>
          )
        )}
      </DataState>
    </Section>
  );
}
