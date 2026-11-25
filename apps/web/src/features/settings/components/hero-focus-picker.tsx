"use client";

import { formatHeroFocus, parseHeroFocus, type HeroFocus } from "@pvh/shared";
import { useState, type KeyboardEvent, type MouseEvent } from "react";
import { cn, CoverImage } from "@/shared/ui";

const STEP = 5;
const clamp = (v: number) => Math.min(100, Math.max(0, Math.round(v)));

// Điểm lấy nét của banner (site.hero_focus, bước 49): bấm lên ảnh để đặt, hoặc dùng phím mũi tên (5% mỗi lần). Chấm tròn chỉ
// chỗ đã chọn; khi banner bị cắt theo khung, phần quanh điểm này luôn hiện (object-position).
export function HeroFocusPicker({
  name,
  value,
  imageUrl,
  disabled,
  describedBy,
  onChange,
}: {
  name: string;
  value: string;
  imageUrl: string | null;
  disabled: boolean;
  describedBy?: string;
  onChange?: (value: string) => void;
}) {
  const [focus, setFocus] = useState<HeroFocus>(parseHeroFocus(value));

  function set(next: HeroFocus) {
    const f = { x: clamp(next.x), y: clamp(next.y) };
    setFocus(f);
    onChange?.(formatHeroFocus(f));
  }

  function onClick(e: MouseEvent<HTMLButtonElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || e.detail === 0) return; // detail 0 = bấm bằng bàn phím (Enter/Space)
    set({ x: ((e.clientX - r.left) / r.width) * 100, y: ((e.clientY - r.top) / r.height) * 100 });
  }

  function onKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const move: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
    const d = move[e.key];
    if (!d) return;
    e.preventDefault();
    set({ x: focus.x + d[0], y: focus.y + d[1] });
  }

  return (
    <div className="space-y-2">
      <input type="hidden" name={name} value={formatHeroFocus(focus)} />
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        onKeyDown={onKeyDown}
        aria-describedby={describedBy}
        aria-label={`Điểm lấy nét: ${focus.x}% từ trái, ${focus.y}% từ trên. Bấm lên ảnh hoặc dùng phím mũi tên để dời.`}
        className={cn(
          "relative block aspect-video w-full max-w-md overflow-hidden rounded-xl border border-border focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
          disabled ? "cursor-not-allowed" : "cursor-crosshair",
        )}
      >
        <CoverImage src={imageUrl} label={imageUrl ? null : "Chưa có ảnh banner"} className="pointer-events-none size-full" />
        <span
          aria-hidden
          className="pointer-events-none absolute size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white bg-primary shadow-(--shadow-raised) ring-2 ring-navy/40"
          style={{ left: `${focus.x}%`, top: `${focus.y}%` }}
        />
      </button>
      <p className="text-xs text-muted tabular-nums">
        Đang chọn: {focus.x}% từ trái, {focus.y}% từ trên.
      </p>
    </div>
  );
}
