"use client";

import { REPORT_NOTE_MAX, REPORT_PERIOD_KIND_NAMES, REPORT_PERIOD_KINDS, REPORT_PERIOD_NAME_MAX, type ReportPeriodDto, type ReportPeriodKind } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { formatDate, formatDateTime, fromDateTimeLocal, toDateTimeLocal } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Badge, Button, DataState, DateInput, DateTimeInput, Dialog, EmptyState, errorClass, Input, Section, Select, Table, Textarea, useConfirm, useToast } from "@/shared/ui";
import { createReportPeriod, deleteReportPeriod, getReportProgress, listReportPeriods, updateReportPeriod } from "../api/report-cards-api";
import { ReportClassPanel } from "./report-class-panel";

type FormState = { mode: "create" } | { mode: "edit"; period: ReportPeriodDto };
const loadProgress = (id: string) => (id ? getReportProgress(id) : Promise.resolve(null));

// Trang "Phiếu liên lạc" của Ban giám hiệu (bước 53): tạo/sửa đợt báo điểm, tiến độ theo lớp (chỉ số lượng), bấm vào lớp để
// xem/in phiếu (chỉ đọc; GVCN nhập và gửi).
export function PrincipalReportCards() {
  const list = useData(listReportPeriods, "");
  const toast = useToast();
  const ask = useConfirm();
  const [periodPick, setPeriodPick] = useState<string | null>(null);
  const [form, setForm] = useState<FormState | null>(null);
  const [kind, setKind] = useState<ReportPeriodKind>("MID");
  const [semesterId, setSemesterId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [openClass, setOpenClass] = useState<string | null>(null);
  const data = list.data;
  const period = data?.periods.find((p) => p.id === periodPick) ?? data?.periods[0] ?? null;
  const progress = useData(loadProgress, period?.id ?? "");

  function openForm(next: FormState) {
    setError(null);
    setForm(next);
    if (next.mode === "create") {
      setKind("MID");
      setSemesterId(data?.currentSemesterId ?? data?.semesters[0]?.id ?? "");
    }
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!form) return;
    const f = new FormData(e.currentTarget);
    const deadline = String(f.get("sendDeadline") ?? "");
    const body = {
      name: String(f.get("name") ?? "").trim(),
      fromDate: String(f.get("fromDate") ?? ""),
      toDate: String(f.get("toDate") ?? ""),
      sendDeadline: deadline ? fromDateTimeLocal(deadline) : null,
      note: String(f.get("note") ?? "").trim() || null,
    };
    setError(null);
    try {
      if (form.mode === "create") {
        const created = await createReportPeriod({ ...body, semesterId, kind });
        setPeriodPick(created.id);
        toast.success(`Đã tạo đợt ${created.name}. Giáo viên chủ nhiệm thấy đợt này ở trang Phiếu liên lạc.`);
      } else {
        const sent = form.period.cardsSent > 0;
        await updateReportPeriod(form.period.id, sent ? { name: body.name, sendDeadline: body.sendDeadline, note: body.note } : body);
        toast.success("Đã lưu đợt báo điểm.");
      }
      setForm(null);
      list.reload();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function onDelete(p: ReportPeriodDto) {
    if (!(await ask({ title: `Xoá đợt ${p.name}?`, message: "Dữ liệu giáo viên chủ nhiệm đã nhập cho đợt (nghỉ, rèn luyện tạm, nhận xét) bị xoá theo. Đợt đã có phiếu gửi thì không xoá được.", confirmLabel: "Xoá đợt", tone: "danger" }))) return;
    try {
      await deleteReportPeriod(p.id);
      setPeriodPick(null);
      list.reload();
      toast.success("Đã xoá đợt.");
    } catch (err) {
      setError(errorText(err));
    }
  }

  const editing = form?.mode === "edit" ? form.period : null;
  const locked = !!editing && editing.cardsSent > 0;
  const semester = data?.semesters.find((s) => s.id === (editing?.semesterId ?? semesterId));
  return (
    <DataState loading={!data && !list.error} error={list.error} onRetry={list.reload} hasData={!!data}>
      {data && (
        <div className="space-y-6">
          {error && !form && <p className={errorClass}>{error}</p>}
          <div className="flex flex-wrap items-end gap-3">
            {data.periods.length > 0 && (
              <label className="space-y-1 text-sm">
                <span className="block">Đợt báo điểm</span>
                <Select value={period?.id ?? ""} onChange={(e) => (setPeriodPick(e.target.value), setOpenClass(null))} className="w-auto">
                  {data.periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} – {p.semesterName} ({REPORT_PERIOD_KIND_NAMES[p.kind]})
                    </option>
                  ))}
                </Select>
              </label>
            )}
            {data.canManage && <Button onClick={() => openForm({ mode: "create" })}>Tạo đợt báo điểm</Button>}
            {data.canManage && period && (
              <>
                <Button variant="secondary" onClick={() => openForm({ mode: "edit", period })}>
                  Sửa đợt
                </Button>
                {period.cardsSent === 0 && (
                  <Button variant="ghost" onClick={() => void onDelete(period)}>
                    Xoá đợt
                  </Button>
                )}
              </>
            )}
          </div>

          {!period ? (
            <EmptyState>Chưa có đợt báo điểm nào. Tạo đợt giữa kỳ (giáo viên chủ nhiệm nhập nghỉ, rèn luyện tạm, nhận xét) hoặc cuối kỳ (lấy tổng kết đã công bố).</EmptyState>
          ) : (
            <Section title={`Tiến độ ${period.name}`} description={`${formatDate(period.fromDate)} – ${formatDate(period.toDate)}${period.sendDeadline ? ` · hạn gửi ${formatDateTime(period.sendDeadline)}` : ""}${period.note ? ` · ${period.note}` : ""}`}>
              <DataState loading={!progress.data && !progress.error} error={progress.error} onRetry={progress.reload} skeleton="table" hasData={!!progress.data}>
                {progress.data && (
                  <Table dense stickyFirstColumn>
                    <thead>
                      <tr>
                        <th className="px-2 py-2 text-left">Lớp</th>
                        <th className="px-2 py-2">Số em</th>
                        <th className="px-2 py-2">Đã gửi</th>
                        <th className="px-2 py-2">Đã xác nhận</th>
                        <th className="px-2 py-2">Lớp–môn thiếu cột TX</th>
                        <th className="px-2 py-2 text-left">Chủ nhiệm</th>
                        <th className="px-2 py-2" />
                      </tr>
                    </thead>
                    <tbody>
                      {progress.data.classes.map((c) => (
                        <tr key={c.classId}>
                          <th scope="row" className="px-2 py-2 text-left font-medium">
                            {c.className}
                          </th>
                          <td className="px-2 py-2 text-center tabular-nums">{c.students}</td>
                          <td className="px-2 py-2 text-center tabular-nums">{c.sent < c.students ? <Badge tone="warning">{c.sent}</Badge> : c.sent}</td>
                          <td className="px-2 py-2 text-center tabular-nums">{c.acked}</td>
                          <td className="px-2 py-2 text-center tabular-nums">{c.regularGaps > 0 ? <Badge tone="warning">{c.regularGaps}</Badge> : "0"}</td>
                          <td className="px-2 py-2">{c.homeroomProblemText ? <Badge tone="warning">{c.homeroomProblemText}</Badge> : "Có"}</td>
                          <td className="px-2 py-2">
                            <Button size="sm" variant="ghost" onClick={() => setOpenClass(openClass === c.classId ? null : c.classId)}>
                              {openClass === c.classId ? "Ẩn" : "Xem lớp"}
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </Table>
                )}
              </DataState>
            </Section>
          )}
          {period && openClass && (
            <Section title="Phiếu của lớp (chỉ xem)">
              <ReportClassPanel key={`${period.id}:${openClass}`} periodId={period.id} classId={openClass} />
            </Section>
          )}

          <Dialog open={!!form} onClose={() => setForm(null)} title={editing ? `Sửa đợt ${editing.name}` : "Tạo đợt báo điểm"} size="md">
            {form && (
              <form onSubmit={(e) => void onSubmit(e)} className="space-y-3" key={editing?.id ?? "new"}>
                {!editing && (
                  <div className="grid gap-3 sm:grid-cols-2">
                    <label className="space-y-1 text-sm">
                      <span className="block">Học kỳ</span>
                      <Select value={semesterId} onChange={(e) => setSemesterId(e.target.value)}>
                        {data.semesters.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.name} ({formatDate(s.startDate)} – {formatDate(s.endDate)})
                          </option>
                        ))}
                      </Select>
                    </label>
                    <label className="space-y-1 text-sm">
                      <span className="block">Loại đợt</span>
                      <Select value={kind} onChange={(e) => setKind(e.target.value as ReportPeriodKind)}>
                        {REPORT_PERIOD_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {REPORT_PERIOD_KIND_NAMES[k]}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </div>
                )}
                <p className="text-xs text-muted">
                  {(editing?.kind ?? kind) === "MID"
                    ? "Giữa kỳ: giáo viên chủ nhiệm nhập số buổi nghỉ, rèn luyện tạm, nhận xét; ĐTB là TB tạm tính."
                    : "Cuối kỳ: lấy kết quả chính thức từ tổng kết; chỉ gửi được sau khi Ban giám hiệu chốt và công bố tổng kết. Đợt phải kết thúc đúng ngày cuối học kỳ."}
                </p>
                <label className="block space-y-1 text-sm">
                  <span className="block">Tên đợt</span>
                  <Input name="name" required maxLength={REPORT_PERIOD_NAME_MAX} defaultValue={editing?.name ?? ""} placeholder="Đợt 1" />
                </label>
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="space-y-1 text-sm">
                    <span className="block">Từ ngày</span>
                    <DateInput name="fromDate" required disabled={locked} defaultValue={editing?.fromDate ?? semester?.startDate ?? ""} min={semester?.startDate} max={semester?.endDate} />
                  </label>
                  <label className="space-y-1 text-sm">
                    <span className="block">Đến ngày</span>
                    <DateInput name="toDate" required disabled={locked} defaultValue={editing?.toDate ?? semester?.endDate ?? ""} min={semester?.startDate} max={semester?.endDate} />
                  </label>
                </div>
                {locked && <p className="text-xs text-muted">Đợt đã có phiếu gửi đi: chỉ sửa được tên, hạn gửi và ghi chú.</p>}
                <label className="block space-y-1 text-sm">
                  <span className="block">Hạn giáo viên chủ nhiệm gửi phiếu (tuỳ chọn)</span>
                  <DateTimeInput name="sendDeadline" defaultValue={editing?.sendDeadline ? toDateTimeLocal(editing.sendDeadline) : ""} />
                </label>
                <label className="block space-y-1 text-sm">
                  <span className="block">Ghi chú (tuỳ chọn)</span>
                  <Textarea name="note" rows={2} maxLength={REPORT_NOTE_MAX} defaultValue={editing?.note ?? ""} />
                </label>
                {error && <p className={errorClass}>{error}</p>}
                <div className="flex justify-end gap-2">
                  <Button type="button" variant="secondary" onClick={() => setForm(null)}>
                    Huỷ
                  </Button>
                  <Button type="submit">{editing ? "Lưu" : "Tạo đợt"}</Button>
                </div>
              </form>
            )}
          </Dialog>
        </div>
      )}
    </DataState>
  );
}
