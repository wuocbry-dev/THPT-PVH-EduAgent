"use client";

import type { ReassignTeacherResultDto, TeachingAssignmentDto } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { vnToday } from "@/shared/lib/format";
import { Alert, Button, Checkbox, Dialog, errorClass, Select, Textarea, useConfirm, useToast } from "@/shared/ui";
import { reassignTeacher } from "../api/teaching-api";
import type { TeachingContext } from "./context";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Đổi giáo viên giữa năm (bước 36): phân công cả năm đổi từ học kỳ sau thì tách theo học kỳ (học kỳ trước giữ giáo viên cũ);
// học kỳ áp dụng đã bắt đầu thì giáo viên mới có quyền với cả điểm đã nhập của học kỳ đó, phải xác nhận. Tiết thời khoá
// biểu của học kỳ áp dụng chuyển sang giáo viên mới (trùng tiết thì báo lỗi, không đổi gì).
export function ReassignDialog({
  assignment,
  ctx,
  onClose,
}: {
  assignment: TeachingAssignmentDto;
  ctx: TeachingContext;
  onClose: () => void;
}) {
  const ask = useConfirm();
  const toast = useToast();
  const choices = assignment.semesterId ? ctx.semesters.filter((s) => s.id === assignment.semesterId) : ctx.semesters;
  const today = vnToday();
  const upcoming = choices.find((s) => s.startDate > today) ?? choices.at(-1);
  const [teacherId, setTeacherId] = useState("");
  const [fromSemesterId, setFromSemesterId] = useState(upcoming?.id ?? "");
  const [reason, setReason] = useState("");
  const [understood, setUnderstood] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ReassignTeacherResultDto | null>(null);
  const from = choices.find((s) => s.id === fromSemesterId);
  const started = !!from && from.startDate <= today;
  const split = assignment.semesterId === null && !!from && ctx.semesters.some((s) => s.startDate < from.startDate);

  async function send(confirmCrossDepartment: boolean): Promise<ReassignTeacherResultDto> {
    return reassignTeacher(assignment.id, { teacherId, fromSemesterId, reason: reason.trim(), confirmSameSemester: started && understood, confirmCrossDepartment });
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      let res: ReassignTeacherResultDto;
      try {
        res = await send(false);
      } catch (err) {
        if (err instanceof ApiError && err.status === 409 && err.message.includes("confirmCrossDepartment")) {
          if (!(await ask(`${err.message.replace(/ Gửi confirmCrossDepartment=true.*$/, "")}\n\nVẫn giao dạy chéo tổ?`))) return;
          res = await send(true);
        } else throw err;
      }
      setResult(res);
      ctx.reload();
      toast.success("Đã đổi giáo viên.");
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Đổi giáo viên – ${assignment.className}, ${assignment.subjectName}`} description={`Giáo viên hiện tại: ${assignment.teacherName}`}>
      {result ? (
        <div className="space-y-3 text-sm">
          <p>
            Phân công sau khi đổi:{" "}
            {result.assignments.map((a) => `${a.semesterName ?? "Cả năm"}: ${a.teacherName}`).join("; ")}.
          </p>
          <p>Đã chuyển {result.movedSlots} tiết thời khoá biểu sang giáo viên mới.</p>
          {result.pendingAdjustments > 0 && (
            <Alert tone="info">
              Có {result.pendingAdjustments} đề nghị điều chỉnh điểm do giáo viên cũ gửi đang chờ duyệt; Ban giám hiệu vẫn duyệt hoặc từ chối bình thường.
            </Alert>
          )}
          {result.unavailableWarnings.length > 0 && (
            <Alert tone="warning" title="Trùng tiết bận giáo viên mới đã khai">
              {result.unavailableWarnings.join("; ")}
            </Alert>
          )}
          <Button onClick={onClose}>Đóng</Button>
        </div>
      ) : (
        <form onSubmit={onSubmit} className="space-y-3">
          <label className="block space-y-1 text-sm">
            <span>Giáo viên mới</span>
            <Select value={teacherId} onChange={(e) => setTeacherId(e.target.value)} required>
              <option value="">— Chọn giáo viên —</option>
              {ctx.summary.teachers
                .filter((t) => t.teacherId !== assignment.teacherId)
                .map((t) => (
                  <option key={t.teacherId} value={t.teacherId}>
                    {t.teacherName} ({t.teacherCode}){t.departmentName ? ` · ${t.departmentName}` : ""}
                  </option>
                ))}
            </Select>
          </label>
          <label className="block space-y-1 text-sm">
            <span>Áp dụng từ</span>
            <Select value={fromSemesterId} onChange={(e) => (setFromSemesterId(e.target.value), setUnderstood(false))} required>
              {choices.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </Select>
          </label>
          {split && (
            <p className="text-sm text-muted">
              Phân công cả năm sẽ tách theo học kỳ: các học kỳ trước giữ {assignment.teacherName} (vẫn xem và sửa trong hạn điểm đã nhập), từ {from?.name} là giáo viên mới.
            </p>
          )}
          {started && (
            <>
              <Alert tone="warning" title={`${from?.name} đã bắt đầu`}>
                Giáo viên mới sẽ có quyền với điểm học kỳ này, kể cả điểm {assignment.teacherName} đã nhập.
              </Alert>
              <Checkbox label="Tôi hiểu và vẫn đổi giáo viên trong học kỳ đang dạy" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} required />
            </>
          )}
          <label className="block space-y-1 text-sm">
            <span>Lý do (ghi vào nhật ký)</span>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} required minLength={5} maxLength={300} rows={2} />
          </label>
          {error && <p className={errorClass}>{error}</p>}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={busy || (started && !understood)}>
              Đổi giáo viên
            </Button>
            <Button variant="secondary" onClick={onClose}>
              Huỷ
            </Button>
          </div>
        </form>
      )}
    </Dialog>
  );
}
