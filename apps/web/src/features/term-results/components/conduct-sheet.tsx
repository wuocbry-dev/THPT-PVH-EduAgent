"use client";

import {
  CONDUCT_ABSENCE_MAX,
  CONDUCT_COMMENT_MAX,
  HOMEROOM_PROBLEM_CONSEQUENCE,
  RESULT_LEVEL_NAMES,
  RESULT_LEVELS,
  type ConductRowDto,
  type ResultLevel,
} from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, DataState, Dialog, EmptyState, errorClass, Input, Select, Table, Textarea, useToast } from "@/shared/ui";
import { getConduct, reopenConduct, saveConduct } from "../api/term-results-api";
import { RankingNote } from "./term-parts";

interface Draft {
  level: ResultLevel | "";
  comment: string;
  ex: string;
  un: string;
}

const baseOf = (r: ConductRowDto): Draft => ({
  level: r.level ?? "",
  comment: r.comment ?? "",
  ex: r.absencesExcused === null ? "" : String(r.absencesExcused),
  un: r.absencesUnexcused === null ? "" : String(r.absencesUnexcused),
});
const same = (a: Draft, b: Draft) => a.level === b.level && a.comment.trim() === b.comment.trim() && (a.ex || "0") === (b.ex || "0") && (a.un || "0") === (b.un || "0");
const count = (v: string) => (v.trim() === "" ? 0 : Number(v));
function problemOf(d: Draft): string | null {
  for (const v of [d.ex, d.un]) {
    const n = count(v);
    if (!Number.isInteger(n) || n < 0 || n > CONDUCT_ABSENCE_MAX) return `Số buổi nghỉ là số nguyên từ 0 đến ${CONDUCT_ABSENCE_MAX}`;
  }
  if (!d.level && (d.comment.trim() || count(d.ex) || count(d.un))) return "Chọn mức rèn luyện trước khi ghi nhận xét, số buổi nghỉ";
  return null;
}

const loadSheet = (key: string) => {
  if (!key) return Promise.resolve(null);
  const [classId, semesterId] = key.split(":") as [string, string];
  return getConduct({ classId, semesterId });
};

// Bảng rèn luyện một lớp trong một học kỳ. Chủ nhiệm: chọn mức nhanh, nhận xét, số buổi nghỉ (có phép / không phép), lưu theo
// lô. BGH: xem, mở lại cho lớp khi đã quá hạn hoặc khoá sổ (có lý do và thời hạn). Rèn luyện cả năm tính tự động từ hai học kỳ.
// Nơi gọi đặt key={`${classId}:${semesterId}`} để đổi lớp/học kỳ thì bỏ các thay đổi chưa lưu của bảng cũ.
export function ConductSheet({ classId, semesterId }: { classId: string; semesterId: string }) {
  const sheet = useData(loadSheet, classId && semesterId ? `${classId}:${semesterId}` : "");
  const toast = useToast();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [bulk, setBulk] = useState<ResultLevel | "">("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reopening, setReopening] = useState(false);

  const data = sheet.data;
  const rows = data?.rows ?? [];
  const changed = rows.filter((r) => drafts[r.studentId] && !same(drafts[r.studentId]!, baseOf(r)));
  const invalid = changed.filter((r) => problemOf(drafts[r.studentId]!));

  function edit(r: ConductRowDto, patch: Partial<Draft>) {
    setDrafts((prev) => ({ ...prev, [r.studentId]: { ...(prev[r.studentId] ?? baseOf(r)), ...patch } }));
  }

  function fillEmpty() {
    if (!bulk) return;
    setDrafts((prev) => {
      const next = { ...prev };
      for (const r of rows) {
        const d = next[r.studentId] ?? baseOf(r);
        if (!d.level) next[r.studentId] = { ...d, level: bulk };
      }
      return next;
    });
  }

  async function onSave() {
    if (!data || changed.length === 0) return;
    if (invalid.length > 0) return setError(`${invalid.length} dòng còn lỗi, hãy sửa trước khi lưu`);
    setBusy(true);
    setError(null);
    try {
      const res = await saveConduct(
        data.classId,
        data.semesterId,
        changed.map((r) => {
          const d = drafts[r.studentId]!;
          return { studentId: r.studentId, level: d.level || null, comment: d.comment.trim() || null, absencesExcused: count(d.ex), absencesUnexcused: count(d.un) };
        }),
      );
      setDrafts({});
      sheet.reload();
      toast.success(`Đã lưu rèn luyện: ${res.created} mới, ${res.updated} sửa${res.deleted ? `, ${res.deleted} bỏ đánh giá` : ""}.`);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function onReopen(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!data) return;
    const form = new FormData(e.currentTarget);
    setError(null);
    try {
      await reopenConduct(data.classId, { semesterId: data.semesterId, reason: String(form.get("reason") ?? "").trim(), days: Number(form.get("days")) });
      setReopening(false);
      sheet.reload();
      toast.success("Đã mở lại đánh giá rèn luyện cho lớp.");
    } catch (err) {
      setError(errorText(err));
    }
  }

  const rated = rows.filter((r) => r.level).length;
  return (
    <DataState loading={!data && !sheet.error} error={sheet.error} onRetry={sheet.reload} skeleton="table" hasData={!!data}>
      {data && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              Lớp <strong>{data.className}</strong> · {data.semesterName} – {data.schoolYearName} · đã đánh giá {rated}/{rows.length}
            </span>
            {data.deadline && <Badge tone={new Date(data.deadline) < new Date() ? "danger" : "neutral"}>Hạn: {formatDateTime(data.deadline)}</Badge>}
            {data.semesterLocked && <Badge tone="danger">Học kỳ đã khoá sổ</Badge>}
            {data.reopenedUntil && <Badge tone="warning">BGH mở lại tới {formatDateTime(data.reopenedUntil)}</Badge>}
            {data.finalized && <Badge tone="primary">Đã chốt tổng kết</Badge>}
          </div>
          {data.view === "PRINCIPAL" && data.homeroomProblemText && (
            <Alert tone="warning" title={`Lớp ${data.className}: ${data.homeroomProblemText}`}>
              Chỉ giáo viên chủ nhiệm nhập được rèn luyện nên lớp này {HOMEROOM_PROBLEM_CONSEQUENCE} (Học vụ → Lớp học).
            </Alert>
          )}
          {data.view === "HOMEROOM" && !data.canEdit && (
            <Alert tone="warning">
              {data.semesterLocked ? "Học kỳ đã khoá sổ" : "Đã quá hạn đánh giá"}: không sửa được rèn luyện. Cần Ban giám hiệu mở lại cho lớp.
            </Alert>
          )}
          {data.canEdit && data.finalized && (
            <Alert tone="info">Tổng kết học kỳ đã chốt: lưu thay đổi sẽ cập nhật bản tổng kết của các em (có ghi lịch sử).</Alert>
          )}
          {data.reopenReason && <p className="text-sm text-muted">Lý do mở lại: {data.reopenReason}</p>}
          <RankingNote note={data.note} />
          {error && <p className={errorClass}>{error}</p>}

          {rows.length === 0 ? (
            <EmptyState>Lớp chưa có học sinh trong học kỳ này.</EmptyState>
          ) : (
            <>
              {data.canEdit && (
                <div className="flex flex-wrap items-end gap-2">
                  <label className="space-y-1 text-sm">
                    <span className="block">Điền nhanh cho các em chưa có mức</span>
                    <Select value={bulk} onChange={(e) => setBulk(e.target.value as ResultLevel | "")} className="w-40">
                      <option value="">— Chọn mức —</option>
                      {RESULT_LEVELS.map((l) => (
                        <option key={l} value={l}>
                          {RESULT_LEVEL_NAMES[l]}
                        </option>
                      ))}
                    </Select>
                  </label>
                  <Button variant="secondary" disabled={!bulk} onClick={fillEmpty}>
                    Điền
                  </Button>
                </div>
              )}
              <Table stickyFirstColumn dense label={`Rèn luyện lớp ${data.className}`}>
                <thead className="border-b border-border">
                  <tr>
                    <th className="px-2 py-2">STT</th>
                    <th className="px-2 py-2">Họ và tên</th>
                    <th className="px-2 py-2">Mức rèn luyện</th>
                    <th className="px-2 py-2">Nhận xét</th>
                    <th className="px-2 py-2 text-right">Nghỉ có phép</th>
                    <th className="px-2 py-2 text-right">Nghỉ không phép</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {rows.map((r, i) => {
                    const d = drafts[r.studentId] ?? baseOf(r);
                    const problem = drafts[r.studentId] ? problemOf(d) : null;
                    const pending = changed.includes(r);
                    return (
                      <tr key={r.studentId} className={problem ? "bg-danger-soft" : pending ? "bg-warning-soft" : ""}>
                        <td className="px-2 py-1">{i + 1}</td>
                        <td className="px-2 py-1">
                          <span className="block whitespace-nowrap">{r.fullName}</span>
                          <span className="font-mono text-xs text-muted">{r.studentCode}</span>
                          {problem && <span className="block text-xs text-danger">{problem}</span>}
                        </td>
                        {data.canEdit ? (
                          <>
                            <td className="px-2 py-1">
                              <Select
                                dense
                                aria-label={`Mức rèn luyện của ${r.fullName}`}
                                value={d.level}
                                onChange={(e) => edit(r, { level: e.target.value as ResultLevel | "" })}
                                className="w-32"
                              >
                                <option value="">—</option>
                                {RESULT_LEVELS.map((l) => (
                                  <option key={l} value={l}>
                                    {RESULT_LEVEL_NAMES[l]}
                                  </option>
                                ))}
                              </Select>
                            </td>
                            <td className="px-2 py-1">
                              <Textarea
                                dense
                                aria-label={`Nhận xét của ${r.fullName}`}
                                value={d.comment}
                                maxLength={CONDUCT_COMMENT_MAX}
                                rows={1}
                                onChange={(e) => edit(r, { comment: e.target.value })}
                                className="min-h-9 w-72"
                              />
                            </td>
                            <td className="px-2 py-1 text-right">
                              <Input
                                dense
                                aria-label={`Số buổi nghỉ có phép của ${r.fullName}`}
                                inputMode="numeric"
                                value={d.ex}
                                onChange={(e) => edit(r, { ex: e.target.value })}
                                className="ml-auto w-20 text-right"
                              />
                            </td>
                            <td className="px-2 py-1 text-right">
                              <Input
                                dense
                                aria-label={`Số buổi nghỉ không phép của ${r.fullName}`}
                                inputMode="numeric"
                                value={d.un}
                                onChange={(e) => edit(r, { un: e.target.value })}
                                className="ml-auto w-20 text-right"
                              />
                            </td>
                          </>
                        ) : (
                          <>
                            <td className="px-2 py-1">{r.level ? RESULT_LEVEL_NAMES[r.level] : <span className="text-muted">Chưa đánh giá</span>}</td>
                            <td className="max-w-sm px-2 py-1 whitespace-pre-line">{r.comment ?? ""}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{r.absencesExcused ?? ""}</td>
                            <td className="px-2 py-1 text-right tabular-nums">{r.absencesUnexcused ?? ""}</td>
                          </>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </Table>
              {data.canEdit && (
                <div className="flex flex-wrap items-center gap-3">
                  <Button disabled={busy || changed.length === 0} onClick={() => void onSave()}>
                    {busy ? "Đang lưu…" : `Lưu ${changed.length ? `${changed.length} dòng` : ""}`.trim()}
                  </Button>
                  {changed.length > 0 && (
                    <Button variant="ghost" disabled={busy} onClick={() => setDrafts({})}>
                      Bỏ thay đổi
                    </Button>
                  )}
                  <span className="text-sm text-muted">Rèn luyện cả năm được tính tự động từ học kỳ I và học kỳ II.</span>
                </div>
              )}
            </>
          )}

          {data.canReopen && (data.semesterLocked || (data.deadline && new Date(data.deadline) < new Date())) && (
            <Button variant="secondary" onClick={() => setReopening(true)}>
              Mở lại cho chủ nhiệm sửa
            </Button>
          )}
          <Dialog open={reopening} onClose={() => setReopening(false)} title={`Mở lại đánh giá rèn luyện lớp ${data.className}`} size="md">
            <form onSubmit={onReopen} className="space-y-3">
              <p className="text-sm text-muted">Giáo viên chủ nhiệm sẽ sửa được rèn luyện {data.semesterName} trong thời gian đã chọn. Việc mở lại được ghi nhật ký.</p>
              <label className="block space-y-1 text-sm">
                <span>Lý do (bắt buộc)</span>
                <Textarea name="reason" required minLength={5} maxLength={300} rows={3} />
              </label>
              <label className="block space-y-1 text-sm">
                <span>Mở trong</span>
                <Select name="days" defaultValue="3" className="w-40">
                  {[1, 3, 7, 14].map((d) => (
                    <option key={d} value={d}>
                      {d} ngày
                    </option>
                  ))}
                </Select>
              </label>
              <div className="flex gap-2">
                <Button type="submit">Mở lại</Button>
                <Button variant="ghost" onClick={() => setReopening(false)}>
                  Huỷ
                </Button>
              </div>
            </form>
          </Dialog>
        </div>
      )}
    </DataState>
  );
}
