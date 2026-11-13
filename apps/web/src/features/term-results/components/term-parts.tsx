"use client";

import {
  RANKING_NOTE,
  RESULT_LEVEL_NAMES,
  RESULT_LEVELS,
  SCORE_VERDICT_NAMES,
  STUDENT_TITLE_NAMES,
  YEAR_OUTCOME_NAMES,
  formatScore,
  type LevelCounts,
  type ResultLevel,
  type StudentTitle,
  type TermSubjectResultDto,
  type YearOutcome,
} from "@pvh/shared";
import { useState } from "react";
import { Alert, Badge, type BadgeTone } from "@/shared/ui";

// Lời nhắc đối chiếu văn bản: hiện ở mọi trang xếp loại/tổng kết (bước 34).
export function RankingNote({ note = RANKING_NOTE }: { note?: string }) {
  return (
    <Alert tone="info" className="max-w-4xl">
      {note}
    </Alert>
  );
}

const LEVEL_TONE: Record<ResultLevel, BadgeTone> = { TOT: "success", KHA: "primary", DAT: "neutral", CHUA_DAT: "danger" };

export function LevelBadge({ level, empty = "Chưa đủ dữ liệu", title }: { level: ResultLevel | null; empty?: string; title?: string }) {
  if (!level) {
    return (
      <Badge tone="warning" title={title}>
        {empty}
      </Badge>
    );
  }
  return <Badge tone={LEVEL_TONE[level]}>{RESULT_LEVEL_NAMES[level]}</Badge>;
}

const OUTCOME_TONE: Record<YearOutcome, BadgeTone> = {
  LEN_LOP: "success",
  HOAN_THANH: "success",
  KIEM_TRA_LAI: "warning",
  REN_LUYEN_HE: "warning",
  KIEM_TRA_LAI_REN_LUYEN_HE: "warning",
  O_LAI_LOP: "danger",
};

export function OutcomeBadge({ outcome }: { outcome: YearOutcome | null }) {
  if (!outcome) return <Badge tone="neutral">Chưa có kết quả</Badge>;
  return <Badge tone={OUTCOME_TONE[outcome]}>{YEAR_OUTCOME_NAMES[outcome]}</Badge>;
}

export function TitleBadge({ title }: { title: StudentTitle | null }) {
  return title ? <Badge tone="primary">{STUDENT_TITLE_NAMES[title]}</Badge> : null;
}

// Kết quả một môn trong bảng tổng kết: ĐTB (môn tính điểm) hoặc Đạt/Chưa đạt (môn nhận xét); "tạm tính"/"chưa đủ" kèm lý do.
export function SubjectResult({ s }: { s: TermSubjectResultDto | null }) {
  if (!s) return <span className="text-muted">·</span>;
  if (s.exempt) return <span className="text-muted">Miễn</span>;
  const why = s.missing.join("; ") || undefined;
  const retest = s.retest ? (s.gradingType === "COMMENT" ? (s.retest.verdict ? SCORE_VERDICT_NAMES[s.retest.verdict] : "") : formatScore(s.retest.value)) : null;
  const main =
    s.gradingType === "COMMENT" ? (
      s.verdict ? (
        <strong className={s.verdict === "FAIL" ? "text-danger" : undefined}>{SCORE_VERDICT_NAMES[s.verdict]}</strong>
      ) : (
        <span className="text-muted">Chưa đủ</span>
      )
    ) : s.average === null ? (
      <span className="text-muted">–</span>
    ) : (
      <strong className={s.retestEligible ? "text-danger" : undefined}>{formatScore(s.average)}</strong>
    );
  return (
    <span title={why}>
      {main}
      {s.provisional && s.average !== null && <span className="ml-1 text-xs text-warning">(tạm tính)</span>}
      {why && <span className="sr-only">: {why}</span>}
      {retest && <span className="block text-xs text-muted">KT lại: {retest}</span>}
    </span>
  );
}

// ───────────── Biểu đồ tỉ lệ mức xếp loại ─────────────

// Thang thứ bậc một màu (primary đậm dần theo mức, đã kiểm tra tương phản ở nền sáng và tối); "chưa đủ dữ liệu" là nền
// trung tính kẻ sọc để không lẫn với các mức. Mỗi nhóm một thanh 100%, khe 2px giữa các đoạn, bo 4px ở hai đầu thanh.
const SEGMENT: Record<ResultLevel | "NONE", string> = {
  TOT: "bg-primary",
  KHA: "bg-primary/80",
  DAT: "bg-primary/62",
  CHUA_DAT: "bg-primary/45",
  NONE: "bg-surface-muted bg-[repeating-linear-gradient(135deg,var(--border-strong)_0_2px,transparent_2px_6px)]",
};
const KEYS = [...RESULT_LEVELS, "NONE"] as const;
const keyName = (k: (typeof KEYS)[number]) => (k === "NONE" ? "Chưa đủ dữ liệu" : RESULT_LEVEL_NAMES[k]);
const pct = (n: number, total: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);
const pctText = (n: number, total: number) => `${pct(n, total).toLocaleString("vi-VN")}%`;

export function LevelShareChart({
  title,
  groups,
  tableId,
}: {
  title: string;
  groups: { key: string; label: string; total: number; counts: LevelCounts }[];
  tableId: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  const shown = groups.filter((g) => g.total > 0);
  if (shown.length === 0) return null;
  const describe = (g: (typeof shown)[number], k: (typeof KEYS)[number]) =>
    `${g.label} – ${keyName(k)}: ${g.counts[k]} học sinh (${pctText(g.counts[k], g.total)})`;
  const activeText = (() => {
    if (!active) return "Rê chuột hoặc dùng phím Tab vào một đoạn để xem số học sinh.";
    const [gk, k] = active.split("|") as [string, (typeof KEYS)[number]];
    const g = shown.find((x) => x.key === gk);
    return g ? describe(g, k) : "";
  })();

  return (
    <figure className="space-y-3 rounded-2xl border border-border bg-surface p-4">
      <figcaption className="space-y-2">
        <span className="block font-semibold">{title}</span>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted" aria-label="Chú giải">
          {KEYS.map((k) => (
            <li key={k} className="flex items-center gap-1.5">
              <span aria-hidden className={`inline-block size-3 rounded-[3px] ${SEGMENT[k]}`} />
              {keyName(k)}
            </li>
          ))}
        </ul>
      </figcaption>
      <p className="min-h-5 text-xs text-muted" aria-live="polite">
        {activeText}
      </p>
      <div className="space-y-2" role="group" aria-label={title} aria-describedby={tableId} onMouseLeave={() => setActive(null)}>
        {shown.map((g) => (
          <div key={g.key} className="grid grid-cols-[6rem_1fr_auto] items-center gap-3 text-sm">
            <span className="truncate">{g.label}</span>
            <div className="flex h-5 gap-0.5 overflow-hidden rounded-[4px]">
              {KEYS.filter((k) => g.counts[k] > 0).map((k) => (
                <button
                  key={k}
                  type="button"
                  aria-label={describe(g, k)}
                  onMouseEnter={() => setActive(`${g.key}|${k}`)}
                  onFocus={() => setActive(`${g.key}|${k}`)}
                  onBlur={() => setActive(null)}
                  className={`h-full cursor-default transition-opacity duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none motion-reduce:transition-none ${SEGMENT[k]} ${
                    active && active !== `${g.key}|${k}` ? "opacity-60" : ""
                  }`}
                  style={{ width: `${pct(g.counts[k], g.total)}%` }}
                />
              ))}
            </div>
            <span className="tabular-nums text-muted">{g.total.toLocaleString("vi-VN")} HS</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

export { pctText };
