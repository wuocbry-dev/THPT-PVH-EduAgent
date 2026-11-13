"use client";

import { useState } from "react";
import { ApiError } from "@/shared/lib/api-client";

import { createAssignment, deleteAssignment, updateAssignment } from "../api/teaching-api";
import type { TeachingContext } from "./context";
import { ReassignDialog } from "./reassign-dialog";
import { Button, errorClass, Input, Select, Table, useConfirm } from "@/shared/ui";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Thao tác có thể cần xác nhận dạy chéo tổ: API trả 409 kèm lời nhắc, người dùng đồng ý thì gửi lại.
async function withCrossConfirm<T>(ask: (question: string) => Promise<boolean>, run: (confirmed: boolean) => Promise<T>): Promise<T | undefined> {
  try {
    return await run(false);
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.message.includes("confirmCrossDepartment")) {
      const message = err.message.replace(/ Gửi confirmCrossDepartment=true.*$/, "");
      if (!(await ask(`${message}\n\nVẫn giao dạy chéo tổ?`))) return undefined;
      return run(true);
    }
    throw err;
  }
}

// Bảng phân công theo lớp: hàng là môn, cột là giáo viên và số tiết; ô thiếu/thừa tô màu cảnh báo.
export function ClassView({ ctx }: { ctx: TeachingContext }) {
  const ask = useConfirm();
  const { summary, assignments, readOnly, scope, semesters } = ctx;
  const [classId, setClassId] = useState(summary.classes[0]?.classId ?? "");
  const [error, setError] = useState<string | null>(null);
  const [extraSubject, setExtraSubject] = useState("");
  const [reassigning, setReassigning] = useState<string | null>(null);
  const cls = summary.classes.find((c) => c.classId === classId);
  const semesterId = scope.semesterId || null;
  const semesterName = semesters.find((s) => s.id === scope.semesterId)?.name ?? "cả năm";

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      ctx.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  const rows = cls?.subjects ?? [];
  // Môn đã có dòng (định mức hoặc phân công) và môn có thể thêm.
  const listed = new Set(rows.map((r) => r.subjectId));
  const addable = ctx.subjects.filter((s) => !listed.has(s.id));
  const extra = ctx.subjects.find((s) => s.id === extraSubject);
  const shown =
    extra && !listed.has(extra.id)
      ? [...rows, { subjectId: extra.id, subjectCode: extra.code, subjectName: extra.name, requiredPeriods: 0, assignedPeriods: 0, teachers: [] }]
      : rows;

  return (
    <section className="space-y-3" aria-label="Phân công theo lớp">
      {error && <p className={errorClass}>{error}</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Lớp</span>
          <Select value={classId} onChange={(e) => setClassId(e.target.value)} className="w-auto">
            {summary.classes.map((c) => (
              <option key={c.classId} value={c.classId}>
                {c.className}
              </option>
            ))}
          </Select>
        </label>
        {cls && (
          <p className="text-sm">
            Đã phân công <strong>{cls.assignedPeriods}</strong>/{cls.requiredPeriods} tiết/tuần ({semesterName})
          </p>
        )}
      </div>

      <Table stickyFirstColumn>
        <thead className="border-b border-border">
          <tr>
            <th className="py-2 pr-3">Môn</th>
            <th className="py-2 pr-3">Định mức</th>
            <th className="py-2 pr-3">Giáo viên</th>
            <th className="py-2 pr-3">Số tiết</th>
            <th className="py-2 pr-3">Tình trạng</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {shown.map((row) => {
            const a = assignments.find(
              (x) => x.classId === classId && x.subjectId === row.subjectId && (x.semesterId === null || x.semesterId === semesterId),
            );
            const status =
              row.requiredPeriods > 0 && row.teachers.length === 0
                ? { label: "Chưa có giáo viên", cls: "bg-danger-soft" }
                : row.requiredPeriods > 0 && row.assignedPeriods < row.requiredPeriods
                  ? { label: `Thiếu ${row.requiredPeriods - row.assignedPeriods} tiết`, cls: "bg-danger-soft" }
                  : row.requiredPeriods > 0 && row.assignedPeriods > row.requiredPeriods
                    ? { label: `Thừa ${row.assignedPeriods - row.requiredPeriods} tiết`, cls: "bg-warning-soft" }
                    : row.requiredPeriods === 0 && a
                      ? { label: "Môn chưa có định mức", cls: "bg-warning-soft" }
                      : { label: row.requiredPeriods > 0 ? "Đủ" : "", cls: "" };
            return (
              <tr key={row.subjectId} className={status.cls}>
                <td className="py-2 pr-3 font-medium">{row.subjectName}</td>
                <td className="py-2 pr-3">{row.requiredPeriods || "—"}</td>
                <td className="py-2 pr-3">
                  <Select
                    disabled={readOnly}
                    aria-label={`Giáo viên môn ${row.subjectName}`}
                    value={a?.teacherId ?? ""}
                    onChange={(e) => {
                      const teacherId = e.target.value;
                      if (!teacherId) return;
                      void run(() =>
                        withCrossConfirm(ask, (confirmed) =>
                          a
                            ? updateAssignment(a.id, { teacherId, confirmCrossDepartment: confirmed })
                            : createAssignment({
                                classId,
                                subjectId: row.subjectId,
                                teacherId,
                                semesterId,
                                periodsPerWeek: row.requiredPeriods || 2,
                                confirmCrossDepartment: confirmed,
                              }),
                        ),
                      );
                    }}
                    className="w-56"
                  >
                    <option value="">— Chưa có —</option>
                    {summary.teachers.map((t) => (
                      <option key={t.teacherId} value={t.teacherId}>
                        {t.teacherName} ({t.teacherCode}){t.departmentName ? ` · ${t.departmentName}` : ""}
                      </option>
                    ))}
                  </Select>
                  {a?.crossDepartment && <span className="ml-2 text-xs text-warning">dạy chéo tổ</span>}
                  {a && a.semesterId === null && semesterId && <span className="ml-2 text-xs text-muted">(cả năm)</span>}
                </td>
                <td className="py-2 pr-3">
                  {a ? (
                    <Input
                      key={`${a.id}:${a.periodsPerWeek}`}
                      type="number"
                      min={1}
                      max={10}
                      disabled={readOnly}
                      defaultValue={a.periodsPerWeek}
                      aria-label={`Số tiết môn ${row.subjectName}`}
                      onBlur={(e) => {
                        const value = Number(e.target.value);
                        if (value !== a.periodsPerWeek) void run(() => updateAssignment(a.id, { periodsPerWeek: value }));
                      }}
                      className="w-20"
                    />
                  ) : (
                    "—"
                  )}
                </td>
                <td className="py-2 pr-3">{status.label}</td>
                <td className="py-2">
                  {a && !readOnly && (
                    <div className="flex flex-wrap gap-1">
                      <Button size="sm" variant="ghost" onClick={() => setReassigning(a.id)}>
                        Đổi giáo viên
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={async () => (await ask(`Bỏ phân công ${row.subjectName} của lớp?`)) && run(() => deleteAssignment(a.id))}
                      >
                        Bỏ
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
          {shown.length === 0 && (
            <tr>
              <td colSpan={6} className="py-4 text-muted">
                Chưa có định mức môn cho khối này. Đặt ở tab «Định mức môn».
              </td>
            </tr>
          )}
        </tbody>
      </Table>

      {!readOnly && addable.length > 0 && (
        <label className="flex flex-wrap items-center gap-2 text-sm">
          <span>Giao thêm môn chưa có định mức:</span>
          <Select value={extraSubject} onChange={(e) => setExtraSubject(e.target.value)} className="w-auto">
            <option value="">— Chọn môn —</option>
            {addable.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </label>
      )}
      {reassigning && assignments.find((x) => x.id === reassigning) && (
        <ReassignDialog assignment={assignments.find((x) => x.id === reassigning)!} ctx={ctx} onClose={() => setReassigning(null)} />
      )}
    </section>
  );
}
