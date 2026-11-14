"use client";

import {
  DEFAULT_SUGGEST_WEIGHTS,
  SUGGEST_STATUS_NAMES,
  SUGGEST_TIME_LIMIT_SEC,
  SUGGEST_WEIGHT_MAX,
  SUGGEST_WEIGHT_NAMES,
  type TimetableSuggestionDto,
  type TimetableSuggestWeights,
} from "@pvh/shared";
import { useEffect, useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { cancelSuggestion, getSuggestion, listSuggestions, retrySuggestion, startSuggestion } from "../api/timetable-api";
import { errorText, type EditorContext } from "./context";
import { Badge, Button, EmptyState, ErrorState, Field, Input, Select, useToast } from "@/shared/ui";

const RUNNING = new Set(["QUEUED", "RUNNING"]);
const WEIGHT_KEYS = Object.keys(DEFAULT_SUGGEST_WEIGHTS) as (keyof TimetableSuggestWeights)[];

// Bước 40 (thay bước 25): gợi ý xếp thời khoá biểu. Kết quả là một bản NHÁP mới để BGH chỉnh tay rồi mới công bố;
// không đụng bản đang công bố. Ô đã khoá của phiên bản gốc được giữ nguyên.
export function SuggestTab({ ctx, onOpenVersion }: { ctx: EditorContext; onOpenVersion: (versionId: string) => void }) {
  const toast = useToast();
  const [semesterId, setSemesterId] = useState(ctx.version?.semesterId ?? ctx.semesters.at(-1)?.id ?? "");
  const [baseId, setBaseId] = useState(ctx.version?.status === "DRAFT" ? ctx.version.id : "");
  const [weights, setWeights] = useState<TimetableSuggestWeights>(DEFAULT_SUGGEST_WEIGHTS);
  const [maxPerDay, setMaxPerDay] = useState(2);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const history = useData(listSuggestions, semesterId || undefined);
  const [current, setCurrent] = useState<TimetableSuggestionDto | null>(null);
  const shown = current ?? history.data?.[0] ?? null;
  const running = !!shown && RUNNING.has(shown.status);

  // Đang xếp: hỏi tiến độ mỗi 1,5 giây.
  useEffect(() => {
    if (!shown || !RUNNING.has(shown.status)) return;
    const timer = setInterval(() => {
      getSuggestion(shown.id)
        .then((s) => {
          setCurrent(s);
          if (!RUNNING.has(s.status)) {
            history.reload();
            ctx.reload();
          }
        })
        .catch(() => undefined);
    }, 1500);
    return () => clearInterval(timer);
  }, [shown, history, ctx]);

  async function act(run: () => Promise<TimetableSuggestionDto>) {
    setPending(true);
    setError(null);
    try {
      setCurrent(await run());
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  if (ctx.readOnly) return <EmptyState>Bạn chỉ có quyền xem thời khoá biểu.</EmptyState>;
  const bases = ctx.versions.filter((v) => v.semesterId === semesterId);

  return (
    <section className="space-y-6" aria-label="Gợi ý xếp lịch">
      <div className="space-y-4 rounded-2xl border border-border p-4">
        <p className="text-sm text-muted">
          Hệ thống đề xuất một <strong>bản nháp mới</strong> thoả mọi ràng buộc cứng (đủ tiết theo phân công, không trùng giáo viên/lớp/phòng, tiết cố
          định, buổi học, tiết giáo viên đã khai bận, phòng bộ môn). Ràng buộc mềm chỉnh bằng trọng số 0–{SUGGEST_WEIGHT_MAX} (0 = bỏ qua). Mỗi lần chạy
          tối đa {SUGGEST_TIME_LIMIT_SEC} giây. Bản nháp phải được rà soát và công bố bằng tay.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Học kỳ">
            {(p) => (
              <Select {...p} value={semesterId} onChange={(e) => { setSemesterId(e.target.value); setBaseId(""); setCurrent(null); }}>
                {ctx.semesters.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
          <Field label="Phiên bản gốc (tuỳ chọn)" hint="Chỉ giữ các ô đã khoá của phiên bản này; phần còn lại được xếp mới.">
            {(p) => (
              <Select {...p} value={baseId} onChange={(e) => setBaseId(e.target.value)}>
                <option value="">Không dùng (xếp từ đầu)</option>
                {bases.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.name}
                  </option>
                ))}
              </Select>
            )}
          </Field>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          {WEIGHT_KEYS.map((k) => (
            <Field key={k} label={SUGGEST_WEIGHT_NAMES[k]}>
              {(p) => (
                <Input
                  {...p}
                  type="number"
                  min={0}
                  max={SUGGEST_WEIGHT_MAX}
                  value={weights[k]}
                  onChange={(e) => setWeights((w) => ({ ...w, [k]: Math.max(0, Math.min(SUGGEST_WEIGHT_MAX, Number(e.target.value) || 0)) }))}
                />
              )}
            </Field>
          ))}
          <Field label="N tiết một môn tối đa trong một ngày">
            {(p) => <Input {...p} type="number" min={1} max={4} value={maxPerDay} onChange={(e) => setMaxPerDay(Math.max(1, Math.min(4, Number(e.target.value) || 2)))} />}
          </Field>
        </div>
        {error && <p className="text-sm text-danger">{error}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            loading={pending}
            disabled={!semesterId || running}
            onClick={() => act(() => startSuggestion({ semesterId, baseVersionId: baseId || null, weights, maxSameSubjectPerDay: maxPerDay }))}
          >
            Gợi ý xếp lịch
          </Button>
        </div>
      </div>

      {history.error && <ErrorState message={history.error} onRetry={history.reload} />}
      {shown ? (
        <SuggestionResult
          s={shown}
          pending={pending}
          onCancel={() => act(() => cancelSuggestion(shown.id))}
          onRetry={() => act(() => retrySuggestion(shown.id))}
          onOpen={() => {
            if (!shown.resultVersionId) return;
            onOpenVersion(shown.resultVersionId);
            toast.success("Đã mở bản nháp vừa gợi ý ở tab Xếp lịch theo lớp");
          }}
        />
      ) : (
        !history.error && <EmptyState>Chưa có lần gợi ý nào cho học kỳ này.</EmptyState>
      )}
    </section>
  );
}

function SuggestionResult({
  s,
  pending,
  onCancel,
  onRetry,
  onOpen,
}: {
  s: TimetableSuggestionDto;
  pending: boolean;
  onCancel: () => void;
  onRetry: () => void;
  onOpen: () => void;
}) {
  const running = RUNNING.has(s.status);
  const tone = s.status === "DONE" ? (s.unplaced.length ? "warning" : "success") : s.status === "FAILED" ? "danger" : "neutral";
  return (
    <div className="space-y-3 rounded-2xl border border-border p-4" aria-live="polite">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-semibold text-navy">{s.name}</h2>
        <Badge tone={tone}>{SUGGEST_STATUS_NAMES[s.status]}</Badge>
        <span className="text-xs text-muted">
          {formatDateTime(s.createdAt)} · hạt giống {s.seed}
          {s.baseVersionName ? ` · giữ ô khoá của "${s.baseVersionName}"` : ""}
        </span>
      </div>
      {running && (
        <div className="space-y-1">
          <div className="h-2 overflow-hidden rounded-full bg-surface-muted" role="progressbar" aria-valuenow={s.progress} aria-valuemin={0} aria-valuemax={100}>
            <div className="h-full bg-primary transition-all" style={{ width: `${s.progress}%` }} />
          </div>
          <p className="text-sm text-muted">Đang xếp… {s.progress}%</p>
        </div>
      )}
      {s.error && <p className="text-sm text-danger">{s.error}</p>}
      {s.status === "DONE" && (
        <>
          <p className="text-sm">
            Xếp được <strong className="tabular-nums">{s.placedPeriods}/{s.totalPeriods}</strong> tiết
            {s.lockedPeriods ? ` (giữ ${s.lockedPeriods} ô đã khoá)` : ""}. Điểm phạt mềm: {s.penalty}
            {s.penaltyParts ? ` (tiết trống ${s.penaltyParts.gaps}, quá N tiết/ngày ${s.penaltyParts.maxPerDay}, cùng ngày ${s.penaltyParts.sameDay}, tiết đôi ${s.penaltyParts.double})` : ""}.
          </p>
          {s.unplaced.length > 0 && (
            <div className="space-y-1">
              <h3 className="text-sm font-semibold">Chưa xếp được và vì sao</h3>
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {s.unplaced.map((u) => (
                  <li key={u.assignmentId}>
                    <span className="font-medium">
                      {u.className} – {u.subjectName} ({u.teacherName}): thiếu {u.missing} tiết.
                    </span>{" "}
                    {u.reasons.join(" ")}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {s.warnings.length > 0 && <p className="text-sm text-warning">{s.warnings.join(" ")}</p>}
        </>
      )}
      <div className="flex flex-wrap gap-2">
        {running && (
          <Button variant="secondary" size="sm" onClick={onCancel} disabled={pending}>
            Huỷ
          </Button>
        )}
        {s.status === "DONE" && s.resultVersionId && (
          <Button size="sm" onClick={onOpen}>
            Mở bản nháp để chỉnh
          </Button>
        )}
        {!running && (
          <Button variant="secondary" size="sm" onClick={onRetry} disabled={pending}>
            Thử lại với hạt giống khác
          </Button>
        )}
      </div>
    </div>
  );
}
