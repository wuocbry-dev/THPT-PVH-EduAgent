"use client";

import {
  CANDIDATE_TYPE_NAMES,
  CANDIDATE_TYPES,
  normalizeScoutNote,
  parseScoutNote,
  SCOUT_NOTE_EXAMPLES,
  SCOUT_NOTE_MAX,
  formatUsd,
  SCOUT_LOW_BUDGET_TEXT,
  SCOUT_RUN_END_NAMES,
  SCOUT_RUN_STATUS_NAMES,
  scoutNoteProblem,
  scoutScheduleText,
  scoutUnderstoodText,
  type CandidateType,
  type ScoutNoteParse,
  type ScoutRequestResultDto,
  type ScoutRequestStatusDto,
  type ScoutRunDto,
} from "@pvh/shared";
import { ChevronDown, Sparkles } from "lucide-react";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { isSessionExpired } from "@/shared/lib/api-client";
import { formatDateTime } from "@/shared/lib/format";
import { errorText } from "@/shared/lib/use-data";
import { Alert, Badge, Button, Dialog, errorClass, Field, Input, Select, useToast, type BadgeTone } from "@/shared/ui";
import { requestScout } from "../api/library-api";

// Bước 45 – "Yêu cầu đề xuất thêm" trên trang Đề xuất từ trợ lý (thủ thư, BGH). Ghi chú được hiểu NGAY KHI GÕ bằng đúng hàm
// của máy chủ (parseScoutNote ở @pvh/shared, danh sách môn do API trạng thái trả về) để điền sẵn ô chọn; máy chủ kiểm lại.

const POLL_MS = 5_000;
const POLL_MAX_MS = 15 * 60_000;
const NOTE_DEBOUNCE_MS = 250;

type FilterKey = "type" | "subjectId" | "gradeLevel";

// Nút chính ở PageHeader + dòng "Hôm nay còn N · bạn còn M lần" (hoặc lý do bị khoá).
export function ScoutRequestButton({ status, onOpen }: { status: ScoutRequestStatusDto | null; onOpen: () => void }) {
  const blocked = !status
    ? "Đang tải…"
    : !status.enabled
      ? "Trợ lý tìm tài liệu đang tắt"
      : status.active
        ? "Trợ lý đang tìm, chờ lượt này xong"
        : status.remaining.school <= 0
          ? "Hôm nay toàn trường đã hết số đề xuất theo yêu cầu"
          : status.remaining.mine <= 0
            ? "Hôm nay bạn đã hết lượt yêu cầu"
            : status.budget.runMaxUsd < status.budget.minRunUsd
              ? SCOUT_LOW_BUDGET_TEXT
              : null;
  return (
    <div className="flex flex-col items-start gap-1 sm:items-end">
      <Button onClick={onOpen} disabled={blocked !== null}>
        <Sparkles className="size-4" aria-hidden />
        Yêu cầu đề xuất thêm
      </Button>
      <p className="text-xs text-muted" aria-live="polite">
        {blocked ?? `Hôm nay còn ${status!.remaining.school} đề xuất · bạn còn ${status!.remaining.mine} lần`}
      </p>
    </div>
  );
}

// Bước 46: lịch lượt tự động + ngân sách hôm nay của trợ lý thư viện (chi phí là ước tính theo giá Anthropic).
export function ScoutBudgetLine({ status }: { status: ScoutRequestStatusDto }) {
  const { budget, autoSchedule } = status;
  return (
    <p className="text-sm text-muted">
      {scoutScheduleText(autoSchedule.schedule, autoSchedule.time)} · Hôm nay đã dùng {formatUsd(budget.spentTodayUsd)} / {formatUsd(budget.dailyCapUsd)} · Mỗi lượt tối đa{" "}
      {formatUsd(budget.runMaxUsd)}
    </p>
  );
}

// Hỏi trạng thái mỗi 5 giây khi có lượt đang chạy; dừng khi xong, khi trang bị ẩn (effect bị dọn khi trang ẩn bằng
// <Activity>, và bỏ lượt hỏi khi tab ẩn), khi hết phiên, hoặc sau 15 phút.
export function useScoutPolling(active: ScoutRunDto | null, reload: () => void) {
  const activeId = active?.id ?? null;
  useEffect(() => {
    if (!activeId) return;
    const startedAt = Date.now();
    const timer = setInterval(() => {
      if (isSessionExpired() || Date.now() - startedAt > POLL_MAX_MS) {
        clearInterval(timer);
        return;
      }
      if (document.visibilityState === "visible") reload();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [activeId, reload]);
}

export function ScoutRunBanner({ run, onHide }: { run: ScoutRunDto; onHide: () => void }) {
  const who = run.mine ? "theo yêu cầu của bạn" : run.trigger === "AUTO" ? "lượt tự động" : `theo yêu cầu của ${run.requestedByName ?? "người khác"}`;
  return (
    <Alert
      tone="info"
      title={`Trợ lý đang tìm ${who}…`}
      action={
        <Button size="sm" variant="ghost" onClick={onHide}>
          Ẩn
        </Button>
      }
    >
      {[runFilters(run), run.note ? `ghi chú: ${run.note}` : null, `${run.count} đề xuất`, `bắt đầu lúc ${formatDateTime(run.startedAt ?? run.createdAt)}`]
        .filter(Boolean)
        .join(" · ")}
      . Kết quả hiện ở danh sách bên dưới khi xong; bạn có thể rời trang.
    </Alert>
  );
}

const runFilters = (run: Pick<ScoutRunDto, "type" | "subjectName" | "gradeLevel">) =>
  scoutUnderstoodText({ type: run.type, subjectName: run.subjectName, gradeLevel: run.gradeLevel });

// Kết quả một lượt cho người đọc: "3 đề xuất từ 3 nguồn · 1 bị bỏ vì sai trích dẫn · 2 nguồn lỗi".
export function runResultText(run: ScoutRunDto): string {
  if (run.status === "QUEUED" || run.status === "RUNNING") return SCOUT_RUN_STATUS_NAMES[run.status];
  if (run.status === "SKIPPED") return "Bỏ qua";
  return [
    `${run.proposed} đề xuất${run.sourcesUsed ? ` từ ${run.sourcesUsed} nguồn` : ""}`,
    run.discarded ? `${run.discarded} bị bỏ vì sai trích dẫn` : null,
    run.rejectedByRules ? `${run.rejectedByRules} bị luật từ chối` : null,
    run.sourcesFailed ? `${run.sourcesFailed} nguồn lỗi` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}

const STATUS_TONE: Record<ScoutRunDto["status"], BadgeTone> = { QUEUED: "primary", RUNNING: "primary", DONE: "success", FAILED: "danger", SKIPPED: "neutral" };

// "Lượt tìm gần đây" (thu gọn được): 10 lượt, ai bấm, định hướng + ghi chú (chữ thường), kết quả, lý do.
export function ScoutRecentRuns({ runs }: { runs: ScoutRunDto[] }) {
  return (
    <details className="group rounded-2xl border border-border bg-surface shadow-sm">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-2xl px-4 py-3 font-semibold text-navy">
        Lượt tìm gần đây ({runs.length})
        <ChevronDown className="size-4 transition-transform duration-150 group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      {runs.length === 0 ? (
        <p className="px-4 pb-4 text-sm text-muted">Chưa có lượt tìm nào. Lượt tự động chạy mỗi ngày khi trợ lý được bật; bạn có thể bấm &quot;Yêu cầu đề xuất thêm&quot;.</p>
      ) : (
        <ul className="divide-y divide-border border-t border-border">
          {runs.map((r) => (
            <li key={r.id} className="space-y-1 px-4 py-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <Badge tone={STATUS_TONE[r.status]}>{SCOUT_RUN_STATUS_NAMES[r.status]}</Badge>
                <span className="font-medium">{r.trigger === "AUTO" ? "Tự động" : (r.requestedByName ?? "Người dùng đã xoá")}</span>
                <span className="text-muted tabular-nums">{formatDateTime(r.createdAt)}</span>
              </div>
              {(runFilters(r) || r.note) && (
                <p className="text-muted">
                  {runFilters(r)}
                  {runFilters(r) && r.note ? " · " : ""}
                  {r.note && <q className="italic">{r.note}</q>}
                </p>
              )}
              <p>{runResultText(r)}</p>
              {r.costUsd !== null && (
                <p className="text-xs text-muted tabular-nums">
                  Chi phí {formatUsd(r.costUsd)}
                  {r.turns ? ` · ${r.turns} vòng` : ""}
                  {r.endKind ? ` · ${SCOUT_RUN_END_NAMES[r.endKind]}` : ""}
                  {r.model ? ` · ${r.model}` : ""}
                </p>
              )}
              {r.reason && <p className="text-xs text-muted">{r.reason}</p>}
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}

// Hộp thoại yêu cầu: số lượng, môn/khối/loại, ghi chú ≤ 150 ký tự. Hiểu ghi chú khi gõ → chip "Đã hiểu" + tự điền ô đang trống
// (ô người dùng đã tự chọn không bị ghi đè; ô tự điền thì sửa lại được). Ghi chú có liên kết/ký tự lạ → báo ngay, khoá nút Gửi.
export function ScoutRequestDialog({
  status,
  onClose,
  onSent,
}: {
  status: ScoutRequestStatusDto;
  onClose: () => void;
  onSent: (result: ScoutRequestResultDto) => void;
}) {
  const toast = useToast();
  const maxCount = Math.max(1, Math.min(status.maxPerRun, status.remaining.school));
  const [count, setCount] = useState(Math.min(3, maxCount));
  const [values, setValues] = useState<Record<FilterKey, string>>({ type: "", subjectId: "", gradeLevel: "" });
  // Ô do người dùng tự chọn (không tự điền đè) và ô đang được điền từ ghi chú.
  const touched = useRef<Set<FilterKey>>(new Set());
  const [auto, setAuto] = useState<Set<FilterKey>>(new Set());
  const [note, setNote] = useState("");
  const [parsed, setParsed] = useState<ScoutNoteParse | null>(null);
  const [noteError, setNoteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      const clean = normalizeScoutNote(note);
      const problem = clean ? scoutNoteProblem(clean) : null;
      setNoteError(problem);
      const result = clean && !problem ? parseScoutNote(clean, status.subjects) : null;
      setParsed(result);
      // Ô người dùng chưa tự chọn → theo ghi chú mới (ghi chú bỏ ý đó thì ô trống lại).
      const guess: Record<FilterKey, string> = {
        type: result?.type ?? "",
        subjectId: result?.subjectId ?? "",
        gradeLevel: result?.gradeLevel ? String(result.gradeLevel) : "",
      };
      const free = (["type", "subjectId", "gradeLevel"] as const).filter((key) => !touched.current.has(key));
      setValues((prev) => ({ ...prev, ...Object.fromEntries(free.map((key) => [key, guess[key]])) }));
      setAuto(new Set(free.filter((key) => guess[key] !== "")));
    }, NOTE_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [note, status.subjects]);

  const choose = (key: FilterKey, value: string) => {
    touched.current.add(key);
    setAuto((prev) => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    });
    setValues((prev) => ({ ...prev, [key]: value }));
  };

  const subjectName = (id: string | undefined) => status.subjects.find((s) => s.id === id)?.name ?? null;
  const understood = parsed
    ? scoutUnderstoodText({ type: parsed.type, subjectName: subjectName(parsed.subjectId), gradeLevel: parsed.gradeLevel, year: parsed.year, exam: parsed.exam })
    : null;
  const autoHint = (key: FilterKey) => (auto.has(key) ? "Điền từ ghi chú – đổi được" : undefined);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (noteError) return;
    setBusy(true);
    setError(null);
    try {
      const result = await requestScout({
        count,
        type: (values.type || null) as CandidateType | null,
        subjectId: values.subjectId || null,
        gradeLevel: values.gradeLevel ? Number(values.gradeLevel) : null,
        note: normalizeScoutNote(note) || null,
      });
      toast.success(result.notice ?? `Đã gửi yêu cầu: trợ lý sẽ tìm ${result.count} tài liệu.`);
      onSent(result);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open onClose={onClose} size="md" title="Yêu cầu đề xuất thêm" description="Trợ lý tìm ở các nguồn được phép rồi gửi đề xuất cho thủ thư/Ban giám hiệu duyệt. Lượt không ra đề xuất nào được hoàn lại.">
      <form onSubmit={submit} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Số lượng" hint={`Tối đa ${maxCount} (còn ${status.remaining.school} hôm nay)`}>
            {(p) => (
              <Select {...p} value={count} onChange={(e) => setCount(Number(e.target.value))}>
                {Array.from({ length: maxCount }, (_, i) => i + 1).map((n) => (
                  <option key={n} value={n}>
                    {n} tài liệu
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Loại" hint={autoHint("type")}>
            {(p) => (
              <Select {...p} value={values.type} onChange={(e) => choose("type", e.target.value)}>
                <option value="">Tất cả</option>
                {CANDIDATE_TYPES.map((t) => (
                  <option key={t} value={t}>
                    {CANDIDATE_TYPE_NAMES[t]}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Môn" hint={autoHint("subjectId")}>
            {(p) => (
              <Select {...p} value={values.subjectId} onChange={(e) => choose("subjectId", e.target.value)}>
                <option value="">Tất cả</option>
                {status.subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Khối" hint={autoHint("gradeLevel")}>
            {(p) => (
              <Select {...p} value={values.gradeLevel} onChange={(e) => choose("gradeLevel", e.target.value)}>
                <option value="">Tất cả</option>
                {[10, 11, 12].map((g) => (
                  <option key={g} value={g}>
                    Khối {g}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <Field
          label={`Ghi chú (${normalizeScoutNote(note).length}/${SCOUT_NOTE_MAX})`}
          hint={`Chỉ mô tả tài liệu cần tìm, ví dụ: ${SCOUT_NOTE_EXAMPLES.map((x) => `"${x}"`).join(", ")}`}
          error={noteError ?? undefined}
        >
          {(p) => <Input {...p} value={note} maxLength={SCOUT_NOTE_MAX + 20} onChange={(e) => setNote(e.target.value)} placeholder={SCOUT_NOTE_EXAMPLES[0]} autoComplete="off" />}
        </Field>
        {understood && !noteError && (
          <p className="inline-flex flex-wrap items-center gap-2 text-sm" aria-live="polite">
            <span className="text-muted">Đã hiểu:</span>
            <Badge tone="primary">{understood}</Badge>
          </p>
        )}
        <p className="text-xs text-muted">Môn, khối, loại là điều kiện bắt buộc: trợ lý chỉ đề xuất tài liệu khớp. Năm, kỳ thi và các từ khác trong ghi chú chỉ là gợi ý.</p>
        {error && <p className={errorClass}>{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" onClick={onClose}>
            Đóng
          </Button>
          <Button type="submit" loading={busy} disabled={!!noteError}>
            Gửi yêu cầu
          </Button>
        </div>
      </form>
    </Dialog>
  );
}
