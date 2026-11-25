"use client";

import {
  clampHeroZoom,
  formatHeroFocus,
  HERO_ZOOM_MAX,
  HERO_ZOOM_MIN,
  panHeroFocus,
  parseHeroFocus,
  type HeroFocus,
  type HeroHeight,
  type HeroLayout,
} from "@pvh/shared";
import { Move, RotateCcw } from "lucide-react";
import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { heroMediaStyle } from "@/shared/lib/hero-style";
import { Button, cn } from "@/shared/ui";

const STEP = 5;
const CENTER: HeroFocus = { x: 50, y: 50 };

// Tỉ lệ ngang/dọc của banner trên màn hình máy tính phổ biến (1920 × 950), để khung căn chỉnh giống trang thật.
const RATIO: Record<HeroLayout, Record<HeroHeight, string>> = {
  full: { low: "aspect-[10/3]", medium: "aspect-[8/3]", high: "aspect-[9/4]" },
  contained: { low: "aspect-[8/3]", medium: "aspect-[13/6]", high: "aspect-[7/4]" },
};

// Căn chỉnh ảnh/video banner (bước 49: site.hero_focus + site.hero_zoom). "Tự động cắt" = phủ kín khung, lấy giữa ảnh;
// "Tự căn chỉnh" = kéo ảnh trong khung (chuột, cảm ứng, phím mũi tên) và phóng to. Khung đúng tỉ lệ kiểu + chiều cao đang chọn.
export function HeroCropEditor({
  initial,
  layout,
  height,
  imageUrl,
  videoUrl,
  disabled,
  describedBy,
  onChange,
}: {
  initial: { focus: string; zoom: string };
  layout: HeroLayout;
  height: HeroHeight;
  imageUrl: string | null;
  // Banner là video: căn theo khung hình đầu của video.
  videoUrl: string | null;
  disabled: boolean;
  describedBy?: string;
  onChange: (key: string, value: string) => void;
}) {
  const [focus, setFocus] = useState<HeroFocus>(parseHeroFocus(initial.focus));
  const [zoom, setZoom] = useState(clampHeroZoom(initial.zoom));
  const [manual, setManual] = useState(() => formatHeroFocus(parseHeroFocus(initial.focus)) !== "50,50" || clampHeroZoom(initial.zoom) !== HERO_ZOOM_MIN);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; from: HeroFocus } | null>(null);
  const hasMedia = !!(videoUrl || imageUrl);
  const active = manual && hasMedia && !disabled;

  function apply(nextFocus: HeroFocus, nextZoom: number) {
    setFocus(nextFocus);
    setZoom(nextZoom);
    onChange("site.hero_focus", formatHeroFocus(nextFocus));
    onChange("site.hero_zoom", String(nextZoom));
  }

  function chooseMode(next: boolean) {
    setManual(next);
    if (!next) apply(CENTER, HERO_ZOOM_MIN);
  }

  // Kích thước gốc của ảnh/video đang hiện (chưa tải xong → null, chưa kéo được).
  function mediaSize() {
    const el = frame.current?.querySelector("img, video");
    if (el instanceof HTMLImageElement && el.naturalWidth) return { width: el.naturalWidth, height: el.naturalHeight };
    if (el instanceof HTMLVideoElement && el.videoWidth) return { width: el.videoWidth, height: el.videoHeight };
    return null;
  }

  function onPointerDown(e: PointerEvent<HTMLDivElement>) {
    if (!active || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, from: focus };
  }
  function onPointerMove(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    const media = mediaSize();
    if (!d || !media) return;
    const r = e.currentTarget.getBoundingClientRect();
    apply(panHeroFocus(d.from, { x: e.clientX - d.x, y: e.clientY - d.y }, { width: r.width, height: r.height }, media, zoom), zoom);
  }
  const endDrag = () => {
    drag.current = null;
  };

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if (!active) return;
    const move: Record<string, [number, number]> = { ArrowLeft: [-STEP, 0], ArrowRight: [STEP, 0], ArrowUp: [0, -STEP], ArrowDown: [0, STEP] };
    const d = move[e.key];
    if (!d) return;
    e.preventDefault();
    const clamp = (v: number) => Math.min(100, Math.max(0, v));
    apply({ x: clamp(focus.x + d[0]), y: clamp(focus.y + d[1]) }, zoom);
  }

  const style = heroMediaStyle({ focus, zoom });
  return (
    <div className="space-y-3" aria-describedby={describedBy}>
      <input type="hidden" name="site.hero_focus" value={formatHeroFocus(focus)} />
      <input type="hidden" name="site.hero_zoom" value={zoom} />

      <div role="radiogroup" aria-label="Cách cắt ảnh" className="inline-flex rounded-xl border border-field-border bg-surface p-1">
        {[
          { value: false, label: "Tự động cắt" },
          { value: true, label: "Tự căn chỉnh" },
        ].map((o) => (
          <label
            key={o.label}
            className={cn(
              "inline-flex h-9 cursor-pointer items-center rounded-lg px-4 text-sm font-medium transition-colors duration-150 has-focus-visible:ring-2 has-focus-visible:ring-accent has-disabled:cursor-not-allowed has-disabled:opacity-60",
              manual === o.value ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground",
            )}
          >
            {/* Không gửi lên máy chủ: giá trị lưu là hai ô ẩn ở trên. */}
            <input type="radio" name="hero-crop-mode" checked={manual === o.value} onChange={() => chooseMode(o.value)} disabled={disabled} className="sr-only" />
            {o.label}
          </label>
        ))}
      </div>

      <div
        ref={frame}
        role={active ? "application" : undefined}
        tabIndex={active ? 0 : undefined}
        aria-label={active ? `Kéo để căn chỉnh, hoặc dùng phím mũi tên. Đang lấy nét ${Math.round(focus.x)}% từ trái, ${Math.round(focus.y)}% từ trên.` : undefined}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onKeyDown={onKeyDown}
        className={cn(
          "relative w-full overflow-hidden rounded-xl border border-border bg-primary-soft select-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
          RATIO[layout][height],
          active && "cursor-grab touch-none active:cursor-grabbing",
        )}
      >
        {videoUrl ? (
          <video src={videoUrl} preload="metadata" muted playsInline aria-hidden style={style} className="pointer-events-none absolute inset-0 size-full object-cover" />
        ) : imageUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={imageUrl} alt="" draggable={false} style={style} className="pointer-events-none absolute inset-0 size-full object-cover" />
        ) : (
          <p className="absolute inset-0 grid place-items-center px-4 text-center text-sm text-muted">
            Chọn hoặc tải ảnh/video ở trên để căn chỉnh. Chưa chọn thì trang chủ dùng ảnh tin mới nhất, tự động cắt.
          </p>
        )}
        {active && (
          <span className="pointer-events-none absolute bottom-2 left-2 inline-flex items-center gap-1.5 rounded-full bg-hero-to/80 px-3 py-1 text-xs text-hero-foreground">
            <Move className="size-3.5" aria-hidden />
            Kéo để căn chỉnh
          </span>
        )}
      </div>

      {manual && hasMedia && (
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex min-w-60 flex-1 items-center gap-3 text-sm">
            <span className="shrink-0">Phóng to</span>
            <input
              type="range"
              min={HERO_ZOOM_MIN}
              max={HERO_ZOOM_MAX}
              step={5}
              value={zoom}
              disabled={disabled}
              onChange={(e) => apply(focus, Number(e.target.value))}
              className="w-full accent-primary"
            />
            <span className="w-12 shrink-0 text-right tabular-nums">{zoom}%</span>
          </label>
          <Button variant="ghost" size="sm" disabled={disabled} onClick={() => apply(CENTER, HERO_ZOOM_MIN)}>
            <RotateCcw className="size-4" aria-hidden />
            Đặt lại
          </Button>
        </div>
      )}
    </div>
  );
}
