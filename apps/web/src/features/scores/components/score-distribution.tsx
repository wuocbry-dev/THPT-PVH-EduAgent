"use client";

import { SCORE_BUCKETS, type ScoreStatGroupDto } from "@pvh/shared";
import { useState } from "react";

const pct = (n: number, total: number) => (total ? Math.round((n / total) * 1000) / 10 : 0);
const pctText = (n: number, total: number) => `${pct(n, total).toLocaleString("vi-VN")}%`;

// Phổ điểm ĐTB môn theo khối: mỗi khối một biểu đồ cột nhỏ cùng thang (%), một màu (một chuỗi nên không cần chú giải).
// Cột ≤ 24px, đầu bo 4px, đáy vuông trên một đường gốc; chỉ ghi số ở cột cao nhất, các cột khác xem bằng rê chuột/focus.
// Số liệu đầy đủ ở bảng "Theo khối" ngay bên dưới (bảng thay thế cho trình đọc màn hình).
export function ScoreDistribution({ groups, tableId }: { groups: ScoreStatGroupDto[]; tableId: string }) {
  const shown = groups.filter((g) => g.averaged > 0);
  if (shown.length === 0) return null;
  const top = Math.max(1, ...shown.flatMap((g) => g.buckets.map((n) => pct(n, g.averaged))));
  return (
    <section className="space-y-3" aria-labelledby="pho-diem-title">
      <div>
        <h3 id="pho-diem-title" className="font-semibold">
          Phổ điểm theo khối
        </h3>
        <p className="text-sm text-muted">Tỉ lệ học sinh theo khoảng ĐTB môn học kỳ (mọi môn). Số liệu chi tiết ở bảng Theo khối.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((g) => (
          <Histogram key={g.key} group={g} top={top} tableId={tableId} />
        ))}
      </div>
    </section>
  );
}

function Histogram({ group, top, tableId }: { group: ScoreStatGroupDto; top: number; tableId: string }) {
  const [active, setActive] = useState<number | null>(null);
  const peak = group.buckets.indexOf(Math.max(...group.buckets));
  const describe = (i: number) => `${SCORE_BUCKETS[i]!.label}: ${group.buckets[i]} học sinh (${pctText(group.buckets[i]!, group.averaged)})`;
  const HEIGHT = 120;
  return (
    <figure className="rounded-2xl border border-border bg-surface p-4">
      <figcaption className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
        <span className="font-semibold">{group.label}</span>
        <span className="text-muted">{group.averaged.toLocaleString("vi-VN")} học sinh có ĐTB</span>
      </figcaption>
      {/* Dòng mô tả cột đang xem (rê chuột/focus); mặc định nêu cột cao nhất. */}
      <p className="mt-2 min-h-5 text-xs text-muted" aria-live="polite">
        {active === null ? `Nhiều nhất: ${describe(peak)}` : describe(active)}
      </p>
      <div
        role="group"
        aria-label={`Phổ điểm ${group.label}`}
        aria-describedby={tableId}
        className="mt-2 flex items-end justify-around gap-0.5 border-b border-border-strong"
        style={{ height: HEIGHT + 20 }}
        onMouseLeave={() => setActive(null)}
      >
        {group.buckets.map((n, i) => {
          const h = Math.round((pct(n, group.averaged) / top) * HEIGHT);
          return (
            <button
              key={SCORE_BUCKETS[i]!.label}
              type="button"
              aria-label={describe(i)}
              onMouseEnter={() => setActive(i)}
              onFocus={() => setActive(i)}
              onBlur={() => setActive(null)}
              className="group flex h-full flex-1 cursor-default flex-col items-center justify-end rounded-t-md focus-visible:outline-none"
            >
              {i === peak && <span className="mb-1 text-xs font-semibold tabular-nums text-foreground">{pctText(n, group.averaged)}</span>}
              <span
                aria-hidden
                className={`block w-full max-w-6 rounded-t-[4px] transition-opacity duration-150 group-focus-visible:ring-2 group-focus-visible:ring-accent ${
                  active !== null && active !== i ? "bg-primary opacity-45" : "bg-primary"
                }`}
                style={{ height: Math.max(n > 0 ? 2 : 0, h) }}
              />
            </button>
          );
        })}
      </div>
      <div aria-hidden className="mt-1 flex justify-around gap-0.5 text-center text-[11px] leading-tight text-muted">
        {SCORE_BUCKETS.map((b) => (
          <span key={b.label} className="flex-1">
            {b.label}
          </span>
        ))}
      </div>
    </figure>
  );
}
