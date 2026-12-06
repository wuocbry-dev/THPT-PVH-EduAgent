"use client";

import {
  ackLabel,
  REPORT_ABSENCE_MAX,
  REPORT_COMMENT_MAX,
  REPORT_PRINT_HINT,
  RESULT_LEVEL_NAMES,
  RESULT_LEVELS,
  type ReportCardDto,
  type ReportClassStudentDto,
  type ResultLevel,
} from "@pvh/shared";
import { useCallback, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, DataState, Dialog, EmptyState, errorClass, Input, Select, Table, Textarea, useConfirm, useToast } from "@/shared/ui";
import { getClassReportCards, getReportClass, remindReportCards, saveReportEntries, sendReportCards } from "../api/report-cards-api";
import { PrintReportCards } from "./print-report-cards";
import { ReportCardSheet } from "./report-card-sheet";

interface Draft {
  ex: string;
  un: string;
  level: ResultLevel | "";
  comment: string;
}

const baseOf = (r: ReportClassStudentDto): Draft => ({
  ex: String(r.entry?.absencesExcused ?? 0),
  un: String(r.entry?.absencesUnexcused ?? 0),
  level: r.entry?.conductLevel ?? "",
  comment: r.entry?.comment ?? "",
});
const same = (a: Draft, b: Draft) => (a.ex || "0") === (b.ex || "0") && (a.un || "0") === (b.un || "0") && a.level === b.level && a.comment.trim() === b.comment.trim();
const count = (v: string) => (v.trim() === "" ? 0 : Number(v));
const invalid = (d: Draft) => [d.ex, d.un].some((v) => !Number.isInteger(count(v)) || count(v) < 0 || count(v) > REPORT_ABSENCE_MAX);

function Status({ r }: { r: ReportClassStudentDto }) {
  if (!r.sent) return <Badge tone="neutral">Chưa gửi</Badge>;
  return (
    <span className="flex flex-col gap-1">
      {r.changed ? <Badge tone="warning">Có thay đổi</Badge> : <Badge tone="primary">Đã gửi {formatDateTime(r.sent.sentAt)}</Badge>}
      {r.ack ? (
        <span className={`text-xs ${r.ack.current ? "text-success" : "text-muted"}`}>
          Đã xem: {ackLabel(r.ack)}
          {!r.ack.current && " – phiên bản cũ"}
        </span>
      ) : (
        <span className="text-xs text-muted">Chưa xác nhận</span>
      )}
    </span>
  );
}

const load = (key: string) => {
  const [periodId, classId] = key.split(":") as [string, string];
  return getReportClass({ periodId, classId });
};

// Phiếu liên lạc của một lớp trong một đợt (bước 53). GVCN: nhập nghỉ/rèn luyện tạm/nhận xét (đợt giữa kỳ), xem, gửi, gửi lại,
// in cả lớp, nhắc em chưa xem. BGH: chỉ xem và in (API chặn ghi). Nơi gọi đặt key={`${periodId}:${classId}`}.
export function ReportClassPanel({ periodId, classId }: { periodId: string; classId: string }) {
  const view = useData(load, `${periodId}:${classId}`);
  const toast = useToast();
  const ask = useConfirm();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ReportClassStudentDto | null>(null);
  const [printing, setPrinting] = useState<ReportCardDto[] | null>(null);
  const donePrinting = useCallback(() => setPrinting(null), []);

  const data = view.data;
  const rows = data?.students ?? [];
  const changedRows = rows.filter((r) => drafts[r.studentId] && !same(drafts[r.studentId]!, baseOf(r)));
  const edit = (r: ReportClassStudentDto, patch: Partial<Draft>) =>
    setDrafts((prev) => ({ ...prev, [r.studentId]: { ...(prev[r.studentId] ?? baseOf(r)), ...patch } }));

  async function run(action: () => Promise<void>) {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  const onSave = () =>
    run(async () => {
      if (!data || changedRows.length === 0) return;
      if (changedRows.some((r) => invalid(drafts[r.studentId]!))) throw new Error(`Số buổi nghỉ là số nguyên từ 0 đến ${REPORT_ABSENCE_MAX}`);
      await saveReportEntries(
        periodId,
        classId,
        changedRows.map((r) => {
          const d = drafts[r.studentId]!;
          return { studentId: r.studentId, absencesExcused: count(d.ex), absencesUnexcused: count(d.un), conductLevel: d.level || null, comment: d.comment.trim() || null };
        }),
      );
      setDrafts({});
      view.reload();
      toast.success(`Đã lưu ${changedRows.length} dòng.`);
    });

  async function onSend() {
    if (!data) return;
    if (changedRows.length > 0) return setError("Còn thay đổi chưa lưu: bấm Lưu trước khi gửi phiếu");
    const fresh = rows.filter((r) => !r.sent).length;
    const again = rows.filter((r) => r.sent && r.changed).length;
    if (fresh + again === 0) return toast.info("Mọi phiếu đã gửi và không có thay đổi.");
    const missing = data.unpublishedSubjects.length ? ` Lưu ý: ${data.unpublishedSubjects.join(", ")} còn đợt giữa kỳ/cuối kỳ chưa công bố nên ô đó sẽ trống.` : "";
    const ok = await ask({
      title: `Gửi phiếu liên lạc lớp ${data.className}?`,
      message: `Gửi mới cho ${fresh} em, gửi lại (phiên bản mới) cho ${again} em. Học sinh nhận thông báo trên cổng (không kèm điểm); phiếu đã gửi được lưu lâu dài, không sửa được – có thay đổi thì gửi lại.${missing}`,
      confirmLabel: "Gửi phiếu",
    });
    if (!ok) return;
    await run(async () => {
      const res = await sendReportCards(periodId, classId);
      view.reload();
      toast.success(`Đã gửi ${res.created} phiếu mới, ${res.updated} phiếu cập nhật.`);
    });
  }

  const onPrint = () =>
    run(async () => {
      const cards = await getClassReportCards(periodId, classId);
      if (cards.length === 0) throw new Error("Lớp chưa có phiếu nào đã gửi để in");
      setPrinting(cards);
    });

  async function onRemind() {
    const pending = rows.filter((r) => r.sent && !(r.ack?.current ?? false)).length;
    if (!(await ask({ title: "Nhắc em chưa xác nhận?", message: `Gửi thông báo trên cổng cho ${pending} em chưa xác nhận phiếu hiện hành (mỗi ngày nhắc lớp một lần).`, confirmLabel: "Nhắc" }))) return;
    await run(async () => {
      const res = await remindReportCards(periodId, classId);
      toast.success(res.reminded ? `Đã nhắc ${res.reminded} em.` : "Mọi em đã xác nhận.");
    });
  }

  const sent = rows.filter((r) => r.sent).length;
  const acked = rows.filter((r) => r.ack?.current).length;
  return (
    <DataState loading={!data && !view.error} error={view.error} onRetry={view.reload} skeleton="table" hasData={!!data}>
      {data && (
        <div className="space-y-3">
          <p className="text-sm">
            Lớp <strong>{data.className}</strong> · {data.period.name} · {rows.length} em · đã gửi {sent} · đã xác nhận {acked}
            {data.period.sendDeadline && ` · hạn gửi ${formatDateTime(data.period.sendDeadline)}`}
          </p>
          {data.homeroomProblemText && <Alert tone="warning">Lớp {data.className}: {data.homeroomProblemText}.</Alert>}
          {data.readOnlyReason && <Alert tone="info">{data.readOnlyReason}</Alert>}
          {data.blockedReason && <Alert tone="warning">{data.blockedReason}</Alert>}
          {data.unpublishedSubjects.length > 0 && (
            <Alert tone="info" title="Môn còn điểm chưa công bố trong đợt">
              {data.unpublishedSubjects.join(", ")}: còn đợt giữa kỳ/cuối kỳ chưa công bố nên phiếu sẽ trống ô đó (nhắc giáo viên bộ môn công bố trước khi gửi).
            </Alert>
          )}
          {data.regularGaps.length > 0 && (
            <Alert tone="warning" title="Thiếu cột thường xuyên theo TT22">
              <ul className="list-disc pl-5">
                {data.regularGaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </Alert>
          )}
          {error && <p className={errorClass}>{error}</p>}

          <div className="flex flex-wrap gap-2">
            {data.canEdit && (
              <Button onClick={() => void onSave()} disabled={busy || changedRows.length === 0}>
                Lưu{changedRows.length ? ` (${changedRows.length})` : ""}
              </Button>
            )}
            {data.canSend && (
              <Button variant={data.canEdit ? "secondary" : "primary"} onClick={() => void onSend()} disabled={busy}>
                Gửi phiếu
              </Button>
            )}
            <Button variant="secondary" onClick={() => void onPrint()} disabled={busy || sent === 0}>
              In cả lớp
            </Button>
            {data.view === "HOMEROOM" && !data.readOnlyReason && (
              <Button variant="secondary" onClick={() => void onRemind()} disabled={busy || sent === 0 || acked === sent}>
                Nhắc em chưa xem
              </Button>
            )}
          </div>
          <p className="text-xs text-muted">{REPORT_PRINT_HINT}</p>

          {rows.length === 0 ? (
            <EmptyState>Lớp chưa có học sinh nào đang học tới cuối đợt này.</EmptyState>
          ) : (
            <Table dense stickyFirstColumn>
              <thead>
                <tr>
                  <th className="px-2 py-2 text-left">Học sinh</th>
                  <th className="px-2 py-2">Nghỉ có phép</th>
                  <th className="px-2 py-2">Nghỉ không phép</th>
                  <th className="px-2 py-2">{data.period.kind === "MID" ? "Rèn luyện tạm" : "KQRL"}</th>
                  <th className="px-2 py-2 text-left">Nhận xét nề nếp</th>
                  <th className="px-2 py-2 text-left">Trạng thái</th>
                  <th className="px-2 py-2" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const d = drafts[r.studentId] ?? baseOf(r);
                  const term = data.period.kind === "TERM";
                  return (
                    <tr key={r.studentId} className="align-top">
                      <th scope="row" className="px-2 py-2 text-left font-medium">
                        {r.fullName}
                        <span className="block text-xs font-normal text-muted tabular-nums">{r.studentCode}</span>
                      </th>
                      {data.canEdit ? (
                        <>
                          <td className="px-2 py-2">
                            <Input dense inputMode="numeric" aria-label={`Nghỉ có phép – ${r.fullName}`} className="w-16" value={d.ex} onChange={(e) => edit(r, { ex: e.target.value })} />
                          </td>
                          <td className="px-2 py-2">
                            <Input dense inputMode="numeric" aria-label={`Nghỉ không phép – ${r.fullName}`} className="w-16" value={d.un} onChange={(e) => edit(r, { un: e.target.value })} />
                          </td>
                          <td className="px-2 py-2">
                            <Select dense aria-label={`Rèn luyện tạm – ${r.fullName}`} className="w-28" value={d.level} onChange={(e) => edit(r, { level: e.target.value as ResultLevel | "" })}>
                              <option value="">—</option>
                              {RESULT_LEVELS.map((l) => (
                                <option key={l} value={l}>
                                  {RESULT_LEVEL_NAMES[l]}
                                </option>
                              ))}
                            </Select>
                          </td>
                          <td className="px-2 py-2">
                            <Textarea
                              dense
                              rows={2}
                              maxLength={REPORT_COMMENT_MAX}
                              aria-label={`Nhận xét nề nếp – ${r.fullName}`}
                              className="min-w-56"
                              value={d.comment}
                              onChange={(e) => edit(r, { comment: e.target.value })}
                            />
                          </td>
                        </>
                      ) : (
                        <>
                          <td className="px-2 py-2 text-center tabular-nums">{term ? (r.preview.absences?.excused ?? "–") : (r.entry?.absencesExcused ?? "–")}</td>
                          <td className="px-2 py-2 text-center tabular-nums">{term ? (r.preview.absences?.unexcused ?? "–") : (r.entry?.absencesUnexcused ?? "–")}</td>
                          <td className="px-2 py-2 text-center">{r.preview.conduct ? RESULT_LEVEL_NAMES[r.preview.conduct] : "–"}</td>
                          <td className="px-2 py-2">{r.preview.comment ?? ""}</td>
                        </>
                      )}
                      <td className="px-2 py-2">
                        <Status r={r} />
                      </td>
                      <td className="px-2 py-2">
                        <Button size="sm" variant="ghost" onClick={() => setPreview(r)}>
                          Xem phiếu
                        </Button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </Table>
          )}

          <Dialog open={!!preview} onClose={() => setPreview(null)} title={preview ? `Phiếu của ${preview.fullName}` : ""} size="lg" description={preview?.changed ? "Phiếu tính lúc này khác bản đã gửi: bấm Gửi phiếu để gửi lại." : "Phiếu tính theo điểm đã công bố lúc này."}>
            {preview && <ReportCardSheet data={preview.preview} version={preview.sent?.version} sentAt={preview.sent?.sentAt ?? null} ack={preview.ack} />}
          </Dialog>
          <PrintReportCards cards={printing} onDone={donePrinting} />
        </div>
      )}
    </DataState>
  );
}
