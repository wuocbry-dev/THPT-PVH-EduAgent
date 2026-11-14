"use client";

import { TIMETABLE_DAY_NAMES, type PlacementOptionDto, type TeachingAssignmentDto, type TimetableSlotDto } from "@pvh/shared";
import { Lock } from "lucide-react";
import { useState } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { useData } from "@/shared/lib/use-data";
import { deleteSlot, getOptions, getSlots, listClassAssignments, lockAllSlots, lockSlot, moveSlot, placeSlot } from "../api/timetable-api";
import { errorText, type EditorContext } from "./context";
import { Button, EmptyState, errorClass, Select, Table, useConfirm } from "@/shared/ui";

// Tải lưới của một lớp trong một phiên bản. `key` = "phiênbản|lớp|năm|phânCôngĐangChọn|phòng" (chuỗi để useData so sánh ổn định).
async function loadGrid(key: string) {
  const [versionId, classId, yearId, assignmentId, roomId] = key.split("|");
  if (!versionId || !classId) return null;
  const [slots, assignments, options] = await Promise.all([
    getSlots(versionId, { classId }),
    listClassAssignments(classId, yearId!),
    assignmentId ? getOptions(versionId, assignmentId, roomId || undefined) : Promise.resolve([] as PlacementOptionDto[]),
  ]);
  return { slots, assignments, options };
}

// Thực hiện một thao tác xếp tiết; nếu giáo viên đã đăng ký bận thì hỏi xác nhận rồi gửi lại (ghi audit_logs ở máy chủ).
async function withUnavailableConfirm<T>(ask: (question: string) => Promise<boolean>, run: (confirmed: boolean) => Promise<T>): Promise<T | undefined> {
  try {
    return await run(false);
  } catch (err) {
    if (err instanceof ApiError && err.status === 409 && err.message.includes("confirmUnavailable")) {
      const message = err.message.replace(/\. Gửi confirmUnavailable=true.*$/, "");
      if (!(await ask(`${message}.\n\nVẫn xếp đè lên tiết bận? (việc này được ghi nhật ký)`))) return undefined;
      return run(true);
    }
    throw err;
  }
}

export function GridTab({ ctx }: { ctx: EditorContext }) {
  const ask = useConfirm();
  const { frame, version, classes, rooms } = ctx;
  const editable = !ctx.readOnly && version?.status === "DRAFT";
  const [classId, setClassId] = useState("");
  const [assignmentId, setAssignmentId] = useState("");
  const [slotId, setSlotId] = useState("");
  const [roomId, setRoomId] = useState("");
  const [hover, setHover] = useState<PlacementOptionDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cls = classes.find((c) => c.id === (classId || classes[0]?.id));
  const activeClassId = cls?.id ?? "";
  const key = version && cls ? `${version.id}|${cls.id}|${cls.schoolYearId}|${assignmentId}|${roomId}` : "";
  const grid = useData(loadGrid, key);

  if (!version) return <EmptyState>Chưa có phiên bản nào. Tạo một bản nháp ở tab «Phiên bản và công bố».</EmptyState>;

  const data = grid.data;
  // Phân công áp dụng cho học kỳ của phiên bản: cả năm hoặc đúng học kỳ.
  const assignments = (data?.assignments ?? []).filter((a) => a.semesterId === null || a.semesterId === version.semesterId);
  const slotAt = (day: number, period: number) => data?.slots.find((s) => s.day === day && s.period === period);
  const optionAt = (day: number, period: number) => data?.options.find((o) => o.day === day && o.period === period);
  const placed = (a: TeachingAssignmentDto) => data?.slots.filter((s) => s.assignmentId === a.id).length ?? 0;
  const selectedAssignment = assignments.find((a) => a.id === assignmentId);
  const selectedSlot = data?.slots.find((s) => s.id === slotId);

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
      grid.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  function dropOrClick(day: number, period: number, dragged?: string) {
    if (!editable) return;
    const existing = slotAt(day, period);
    if (existing) {
      setSlotId(existing.id === slotId ? "" : existing.id);
      setAssignmentId("");
      return;
    }
    // Dời một tiết đã chọn (hoặc đang kéo)
    const moving = dragged?.startsWith("slot:") ? dragged.slice(5) : slotId;
    if (moving) {
      void run(async () => {
        await withUnavailableConfirm(ask, (confirmed) => moveSlot(moving, { day, period, confirmUnavailable: confirmed }));
        setSlotId("");
      });
      return;
    }
    const assignment = dragged?.startsWith("asg:") ? dragged.slice(4) : assignmentId;
    if (!assignment) return setError("Chọn một phân công ở danh sách bên trái (hoặc một tiết đã xếp để dời) trước.");
    const option = optionAt(day, period);
    if (option && !option.ok) return setError(option.blocking.join("; "));
    void run(() =>
      withUnavailableConfirm(ask, (confirmed) =>
        placeSlot(version!.id, { assignmentId: assignment, day, period, roomId: roomId || null, confirmUnavailable: confirmed }),
      ),
    );
  }

  const cellClass = (day: number, period: number, slot: TimetableSlotDto | undefined) => {
    if (slot) return slot.id === slotId ? "border-2 border-primary bg-primary-soft" : "bg-surface-muted";
    const o = optionAt(day, period);
    if (!o) return "";
    if (!o.ok) return "bg-danger-soft text-muted";
    return o.warnings.length > 0 ? "bg-warning-soft" : "bg-success-soft";
  };

  return (
    <section className="space-y-3" aria-label="Xếp lịch">
      {!editable && (
        <p className="rounded-xl border border-warning/40 bg-warning-soft p-2 text-sm">
          {ctx.readOnly
            ? "Bạn chỉ có quyền xem thời khoá biểu."
            : "Phiên bản đang chọn đã công bố nên chỉ xem. Muốn đổi lịch: tạo bản nháp từ bản này, sửa rồi công bố với ngày hiệu lực mới."}
        </p>
      )}
      {error && <p className={errorClass}>{error}</p>}

      {editable && (
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted">Ô khoá được giữ nguyên khi chạy «Gợi ý xếp lịch» từ phiên bản này:</span>
          <Button variant="secondary" size="sm" onClick={() => run(() => lockAllSlots(version.id, true))}>
            Khoá tất cả ô hiện có
          </Button>
          <Button variant="secondary" size="sm" onClick={() => run(() => lockAllSlots(version.id, false))}>
            Bỏ khoá tất cả
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span>Lớp</span>
          <Select
            value={activeClassId}
            onChange={(e) => {
              setClassId(e.target.value);
              setAssignmentId("");
              setSlotId("");
            }}
            className="w-auto"
          >
            {classes.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.schoolYearName})
              </option>
            ))}
          </Select>
        </label>
        {editable && (
          <label className="space-y-1 text-sm">
            <span>Phòng bộ môn (tuỳ chọn)</span>
            <Select value={roomId} onChange={(e) => setRoomId(e.target.value)} className="w-auto">
              <option value="">Không dùng phòng bộ môn</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </Select>
          </label>
        )}
      </div>

      <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
        <aside aria-label="Phân công của lớp" className="space-y-2">
          <h2 className="text-sm font-semibold">Phân công của lớp</h2>
          <ul className="space-y-1">
            {assignments.map((a) => {
              const n = placed(a);
              const missing = a.periodsPerWeek - n;
              return (
                <li key={a.id}>
                  <button
                    type="button"
                    disabled={!editable}
                    draggable={editable}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", `asg:${a.id}`);
                      setAssignmentId(a.id);
                      setSlotId("");
                    }}
                    onClick={() => {
                      setAssignmentId(a.id === assignmentId ? "" : a.id);
                      setSlotId("");
                    }}
                    aria-pressed={a.id === assignmentId}
                    className={`w-full rounded-xl border px-2 py-1 text-left text-sm disabled:opacity-100 ${
                      a.id === assignmentId ? "border-2 border-primary" : "border-border-strong"
                    } ${missing > 0 ? "bg-danger-soft" : "bg-success-soft"}`}
                  >
                    <span className="block font-medium">{a.subjectName}</span>
                    <span className="block text-xs text-muted">
                      {a.teacherName} · {n}/{a.periodsPerWeek} tiết{missing > 0 ? ` (thiếu ${missing})` : ""}
                    </span>
                  </button>
                </li>
              );
            })}
            {assignments.length === 0 && <li className="text-sm text-muted">Lớp chưa có phân công giảng dạy trong học kỳ này.</li>}
          </ul>
          {editable && (
            <p className="text-xs text-muted">
              Chọn một phân công (hoặc kéo nó) rồi bấm ô trên lưới: ô <span className="rounded-xl bg-success-soft px-1">xanh</span> đặt được,{" "}
              <span className="rounded-xl bg-warning-soft px-1">vàng</span> cần xác nhận (giáo viên báo bận), <span className="rounded-xl bg-danger-soft px-1">đỏ</span> không đặt
              được. Bấm một tiết đã xếp để dời hoặc xoá; có thể dùng phím Tab và Enter.
            </p>
          )}
          {selectedSlot && editable && (
            <div className="space-y-2 rounded-xl border border-primary p-2 text-sm">
              <p>
                Đang chọn <strong>{selectedSlot.subjectName}</strong> ({TIMETABLE_DAY_NAMES[selectedSlot.day]} tiết {selectedSlot.period}). Bấm ô trống để dời.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" size="sm" onClick={() => run(() => lockSlot(selectedSlot.id, !selectedSlot.locked))}>
                  {selectedSlot.locked ? "Bỏ khoá ô" : "Khoá ô"}
                </Button>
                <Button variant="secondary" size="sm" onClick={() => run(async () => { await deleteSlot(selectedSlot.id); setSlotId(""); })}>
                  Xoá tiết
                </Button>
                <Button variant="secondary" size="sm" onClick={() => setSlotId("")}>
                  Bỏ chọn
                </Button>
              </div>
            </div>
          )}
        </aside>

        <div className="space-y-2">
          <Table className="min-w-[640px] table-fixed" stickyFirstColumn>
            <thead>
              <tr>
                <th className="w-24 border border-border p-1" />
                {frame.days.map((d) => (
                  <th key={d} className="border border-border p-1">
                    {TIMETABLE_DAY_NAMES[d]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {frame.periods.map((p) => (
                <tr key={p.no}>
                  <th className="border border-border p-1 text-left font-normal">
                    Tiết {p.no}
                    <span className="block text-xs text-muted">
                      {p.start}–{p.end}
                    </span>
                  </th>
                  {frame.days.map((d) => {
                    const slot = slotAt(d, p.no);
                    const option = optionAt(d, p.no);
                    return (
                      <td key={d} className="border border-border p-0">
                        <button
                          type="button"
                          disabled={!editable && !slot}
                          draggable={editable && !!slot}
                          onDragStart={(e) => slot && e.dataTransfer.setData("text/plain", `slot:${slot.id}`)}
                          onDragOver={(e) => editable && e.preventDefault()}
                          onDrop={(e) => {
                            e.preventDefault();
                            dropOrClick(d, p.no, e.dataTransfer.getData("text/plain"));
                          }}
                          onClick={() => dropOrClick(d, p.no)}
                          onMouseEnter={() => setHover(option ?? null)}
                          onFocus={() => setHover(option ?? null)}
                          title={option && !option.ok ? option.blocking.join("; ") : option?.warnings.join("; ")}
                          aria-label={`${TIMETABLE_DAY_NAMES[d]} tiết ${p.no}${slot ? `: ${slot.subjectName}${slot.locked ? " (đã khoá)" : ""}` : ""}`}
                          className={`block h-14 w-full p-1 text-left align-top disabled:cursor-default ${cellClass(d, p.no, slot)}`}
                        >
                          {slot && (
                            <>
                              <span className="flex items-center gap-1 truncate font-medium">
                                {slot.locked && <Lock className="size-3 shrink-0" aria-hidden />}
                                {slot.subjectName}
                              </span>
                              <span className="block truncate text-xs text-muted">
                                {slot.teacherName}
                                {slot.roomName ? ` · ${slot.roomName}` : ""}
                              </span>
                            </>
                          )}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </Table>
          <p className="min-h-5 text-sm" aria-live="polite">
            {hover && (hover.blocking.length > 0 || hover.warnings.length > 0)
              ? `${TIMETABLE_DAY_NAMES[hover.day]} tiết ${hover.period}: ${[...hover.blocking, ...hover.warnings].join("; ")}`
              : selectedAssignment && hover
                ? `${TIMETABLE_DAY_NAMES[hover.day]} tiết ${hover.period}: đặt được`
                : ""}
          </p>
        </div>
      </div>
    </section>
  );
}
