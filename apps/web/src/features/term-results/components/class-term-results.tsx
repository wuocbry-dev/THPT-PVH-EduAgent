"use client";

import {
  needsRetest,
  needsSummer,
  PENDING_OUTCOMES,
  RESULT_LEVEL_NAMES,
  RESULT_LEVELS,
  SCORE_VERDICT_NAMES,
  TERM_RETEST_NOTE,
  YEAR_OUTCOME_NAMES,
  YEAR_OUTCOMES,
  type ClassTermResultsDto,
  type ScoreVerdict,
  type TermStudentResultDto,
} from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Badge, Button, DataState, Dialog, EmptyState, errorClass, Input, Select, Table, useConfirm, useToast } from "@/shared/ui";
import { downloadClassTerm, finalizeTerm, getClassTerm, publishTerm, saveSummer } from "../api/term-results-api";
import { RosterMark } from "@/features/scores";
import { LevelBadge, OutcomeBadge, RankingNote, SubjectResult, TitleBadge } from "./term-parts";

const loadTerm = (key: string) => {
  if (!key) return Promise.resolve(null);
  const [classId, semesterId = ""] = key.split(":") as [string, string?];
  return getClassTerm({ classId, semesterId });
};

// Bộ lọc: theo xếp loại học tập (học kỳ) hoặc theo kết quả cuối năm (cả năm).
type Filter = "" | `l:${string}` | `o:${string}`;
function matches(r: TermStudentResultDto, f: Filter): boolean {
  if (!f) return true;
  const [kind, value] = f.split(":") as ["l" | "o", string];
  if (kind === "l") return (r.learning ?? "NONE") === value;
  return (r.outcome ?? "NONE") === value;
}

// Tổng kết một lớp (học kỳ hoặc cả năm): kết quả từng môn, xếp loại học tập, rèn luyện, số buổi nghỉ; cả năm thêm kết quả
// cuối năm và danh hiệu. Chưa chốt thì là kết quả tính lại (có thể đổi); đã chốt thì là bản chụp. BGH: chốt, công bố lớp,
// nhập kết quả sau hè. Nơi gọi đặt key theo lớp–kỳ.
export function ClassTermResults({ classId, semesterId }: { classId: string; semesterId: string }) {
  const term = useData(loadTerm, classId ? `${classId}:${semesterId}` : "");
  const ask = useConfirm();
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>("");
  const [error, setError] = useState<string | null>(null);
  const [summerFor, setSummerFor] = useState<TermStudentResultDto | null>(null);

  async function run(action: () => Promise<unknown>, done?: string) {
    setError(null);
    try {
      await action();
      if (done) toast.success(done);
    } catch (err) {
      setError(errorText(err));
    }
  }

  const t = term.data;
  const year = t?.semesterId === null;
  const period = t ? (year ? null : t.semesterId) : null;

  async function onFinalize() {
    if (!t) return;
    const missing = t.rows.filter((r) => !r.learning || !r.conduct || (year && !r.outcome)).length;
    const ok = await ask({
      title: `Chốt tổng kết ${year ? "cả năm" : t.periodName} lớp ${t.className}?`,
      message: `Kết quả sẽ được lưu cố định (đổi công thức sau này không làm đổi). Sau khi chốt chỉ sửa qua đề nghị điều chỉnh điểm hoặc khi Ban giám hiệu mở lại rèn luyện.${
        missing ? ` Còn ${missing} em chưa đủ dữ liệu, sẽ được chốt ở trạng thái "Chưa đủ dữ liệu".` : ""
      }`,
      confirmLabel: "Chốt tổng kết",
    });
    if (!ok) return;
    await run(async () => {
      const res = await finalizeTerm({ semesterId: period, classId: t.classId });
      term.reload();
      toast.success(`Đã chốt tổng kết ${res.students} học sinh.`);
    });
  }

  async function onPublish() {
    if (!t) return;
    const ok = await ask({
      title: `Công bố tổng kết lớp ${t.className} cho học sinh?`,
      message: "Các em sẽ xem được kết quả của mình ở mục Điểm của em và nhận thông báo (không kèm kết quả trong thông báo).",
      confirmLabel: "Công bố",
    });
    if (ok) await run(async () => (await publishTerm({ semesterId: period, classId: t.classId }), term.reload()), "Đã công bố tổng kết.");
  }

  const rows = t?.rows.filter((r) => matches(r, filter)) ?? [];
  return (
    <DataState loading={!t && !term.error} error={term.error} onRetry={term.reload} skeleton="table" hasData={!!t}>
      {t && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span>
              Lớp <strong>{t.className}</strong> · {t.periodName} – {t.schoolYearName} · {t.rows.length} học sinh
            </span>
            {t.finalized ? (
              <Badge tone="primary">Đã chốt{t.finalizedAt ? ` lúc ${formatDateTime(t.finalizedAt)}` : ""}</Badge>
            ) : (
              <Badge tone="warning">Chưa chốt: kết quả tạm, có thể thay đổi</Badge>
            )}
            {t.publishedAt && <Badge tone="success">Đã công bố cho học sinh</Badge>}
            {!t.locked && <Badge tone="neutral">{year ? "Chưa khoá sổ cả hai học kỳ" : "Học kỳ chưa khoá sổ"}</Badge>}
          </div>
          <RankingNote note={t.note} />
          {year && <p className="max-w-4xl text-sm text-muted">{TERM_RETEST_NOTE}</p>}
          {error && <p className={errorClass}>{error}</p>}

          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-sm">
              <span className="block">Lọc</span>
              <Select value={filter} onChange={(e) => setFilter(e.target.value as Filter)} className="w-64">
                <option value="">Tất cả học sinh</option>
                {year
                  ? [...YEAR_OUTCOMES.map((o) => [o, YEAR_OUTCOME_NAMES[o]] as const), ["NONE", "Chưa có kết quả"] as const].map(([v, label]) => (
                      <option key={v} value={`o:${v}`}>
                        Kết quả: {label}
                      </option>
                    ))
                  : [...RESULT_LEVELS.map((l) => [l, RESULT_LEVEL_NAMES[l]] as const), ["NONE", "Chưa đủ dữ liệu"] as const].map(([v, label]) => (
                      <option key={v} value={`l:${v}`}>
                        Học tập: {label}
                      </option>
                    ))}
              </Select>
            </label>
            <Button variant="secondary" onClick={() => void run(() => downloadClassTerm(t.classId, period ?? ""))}>
              Xuất Excel
            </Button>
            {t.canFinalize && <Button onClick={() => void onFinalize()}>Chốt tổng kết lớp</Button>}
            {t.canPublish && (
              <Button variant="secondary" onClick={() => void onPublish()}>
                Công bố cho học sinh
              </Button>
            )}
          </div>

          {t.rows.length === 0 ? (
            <EmptyState>Lớp chưa có học sinh trong kỳ này.</EmptyState>
          ) : rows.length === 0 ? (
            <EmptyState>Không có học sinh nào khớp bộ lọc.</EmptyState>
          ) : (
            <Table stickyFirstColumn dense label={`Tổng kết lớp ${t.className}`}>
              <thead className="border-b border-border">
                <tr>
                  <th className="px-2 py-2">Họ và tên</th>
                  {t.subjects.map((s) => (
                    <th key={s.id} className="px-2 py-2 text-center" title={s.gradingType === "COMMENT" ? "Đánh giá bằng nhận xét" : undefined}>
                      {s.name}
                    </th>
                  ))}
                  <th className="px-2 py-2">Học tập</th>
                  <th className="px-2 py-2">Rèn luyện</th>
                  <th className="px-2 py-2 text-right">Nghỉ (P/K)</th>
                  {year && <th className="px-2 py-2">Kết quả</th>}
                  {year && <th className="px-2 py-2">Danh hiệu</th>}
                  {t.canEnterSummer && <th className="px-2 py-2">Sau hè</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {rows.map((r) => (
                  <tr key={r.studentId} className="align-top">
                    <td className="px-2 py-1.5">
                      <span className="block whitespace-nowrap">{r.fullName}</span>
                      <span className="font-mono text-xs text-muted">{r.studentCode}</span>
                      <RosterMark mark={r.mark} />
                    </td>
                    {r.subjects.map((s, i) => (
                      <td key={t.subjects[i]!.id} className="px-2 py-1.5 text-center whitespace-nowrap">
                        <SubjectResult s={s} />
                      </td>
                    ))}
                    <td className="px-2 py-1.5">
                      <LevelBadge level={r.learning} title={r.learningReasons.join("; ") || undefined} />
                      {r.learningReasons.length > 0 && (
                        <ul className="mt-1 max-w-64 list-disc pl-4 text-xs text-muted">
                          {r.learningReasons.map((x) => (
                            <li key={x}>{x}</li>
                          ))}
                        </ul>
                      )}
                      {r.relearning && <span className="mt-1 block text-xs text-muted">Sau kiểm tra lại: {RESULT_LEVEL_NAMES[r.relearning]}</span>}
                    </td>
                    <td className="px-2 py-1.5">
                      <LevelBadge level={r.conduct} empty="Chưa đánh giá" />
                      {r.conductComment && <span className="mt-1 block max-w-56 text-xs text-muted">{r.conductComment}</span>}
                      {r.summer && <span className="mt-1 block text-xs text-muted">Rèn luyện hè: {SCORE_VERDICT_NAMES[r.summer]}</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                      {r.absences ? `${r.absences.excused}/${r.absences.unexcused}` : <span className="text-muted">–</span>}
                    </td>
                    {year && (
                      <td className="px-2 py-1.5">
                        <OutcomeBadge outcome={r.outcome} />
                        {r.outcomeReasons.length > 0 && <span className="mt-1 block max-w-56 text-xs text-muted">{r.outcomeReasons.join("; ")}</span>}
                      </td>
                    )}
                    {year && (
                      <td className="px-2 py-1.5">
                        <TitleBadge title={r.title} />
                      </td>
                    )}
                    {t.canEnterSummer && (
                      <td className="px-2 py-1.5">
                        {r.finalizedAt && PENDING_OUTCOMES.includes(r.initialOutcome!) && (
                          <Button size="sm" variant="secondary" onClick={() => setSummerFor(r)}>
                            Nhập kết quả
                          </Button>
                        )}
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </Table>
          )}
          <p className="max-w-3xl text-xs text-muted">{t.formulaNote}</p>
          {summerFor && (
            <SummerDialog
              key={summerFor.studentId}
              term={t}
              row={summerFor}
              onClose={() => setSummerFor(null)}
              onSaved={() => {
                setSummerFor(null);
                term.reload();
                toast.success("Đã lưu kết quả sau hè.");
              }}
            />
          )}
        </div>
      )}
    </DataState>
  );
}

// BGH nhập kết quả sau hè: điểm kiểm tra lại các môn được kiểm tra lại (môn nhận xét: Đạt/Chưa đạt) và kết quả rèn luyện hè.
function SummerDialog({ term, row, onClose, onSaved }: { term: ClassTermResultsDto; row: TermStudentResultDto; onClose: () => void; onSaved: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const retest = needsRetest(row.initialOutcome);
  const summer = needsSummer(row.initialOutcome);
  const eligible = row.subjects.map((s, i) => ({ s, col: term.subjects[i]! })).filter(({ s }) => s?.retestEligible);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const entries = eligible
      .map(({ col }) => ({ subjectId: col.id, value: String(form.get(`r-${col.id}`) ?? "").trim() }))
      .filter((x) => x.value !== "");
    const summerValue = String(form.get("summer") ?? "") as ScoreVerdict | "";
    setBusy(true);
    setError(null);
    try {
      await saveSummer(row.studentId, {
        retest: retest && entries.length > 0 ? entries : null,
        summer: summer && summerValue ? summerValue : null,
        reason: String(form.get("reason") ?? "").trim() || undefined,
      });
      onSaved();
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} title={`Kết quả sau hè: ${row.fullName}`} description={row.initialOutcome ? YEAR_OUTCOME_NAMES[row.initialOutcome] : undefined} size="md">
      <form onSubmit={onSubmit} className="space-y-3">
        <p className="text-sm text-muted">{TERM_RETEST_NOTE}</p>
        {retest && (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Kiểm tra lại (để trống môn em không kiểm tra lại)</legend>
            {eligible.map(({ s, col }) => {
              const current = s!.retest;
              return (
                <label key={col.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span>
                    {col.name} <span className="text-muted">(cả năm: <SubjectResult s={{ ...s!, retest: null }} />)</span>
                  </span>
                  {col.gradingType === "COMMENT" ? (
                    <Select name={`r-${col.id}`} defaultValue={current?.verdict ?? ""} className="w-40">
                      <option value="">—</option>
                      <option value="PASS">{SCORE_VERDICT_NAMES.PASS}</option>
                      <option value="FAIL">{SCORE_VERDICT_NAMES.FAIL}</option>
                    </Select>
                  ) : (
                    <Input name={`r-${col.id}`} inputMode="decimal" placeholder="vd. 6,5" defaultValue={current?.value?.toString().replace(".", ",") ?? ""} className="w-28" />
                  )}
                </label>
              );
            })}
          </fieldset>
        )}
        {summer && (
          <label className="block space-y-1 text-sm">
            <span>Kết quả rèn luyện trong hè</span>
            <Select name="summer" defaultValue={row.summer ?? ""} className="w-48">
              <option value="">Chưa có kết quả</option>
              <option value="PASS">{SCORE_VERDICT_NAMES.PASS}</option>
              <option value="FAIL">{SCORE_VERDICT_NAMES.FAIL}</option>
            </Select>
          </label>
        )}
        <label className="block space-y-1 text-sm">
          <span>Ghi chú (tuỳ chọn, lưu trong lịch sử)</span>
          <Input name="reason" maxLength={300} />
        </label>
        {error && <p className={errorClass}>{error}</p>}
        <div className="flex gap-2">
          <Button type="submit" disabled={busy}>
            {busy ? "Đang lưu…" : "Lưu và tính lại kết quả"}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            Huỷ
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
