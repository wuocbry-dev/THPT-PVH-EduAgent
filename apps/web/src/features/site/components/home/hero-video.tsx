"use client";

import { shouldAutoplay } from "@pvh/shared";
import { Pause, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";

const PAUSED_KEY = "pvh-hero-video-paused";

function readPaused(): boolean {
  try {
    return window.localStorage.getItem(PAUSED_KEY) === "1";
  } catch {
    return false;
  }
}

function writePaused(paused: boolean) {
  try {
    window.localStorage.setItem(PAUSED_KEY, paused ? "1" : "0");
  } catch {
    // Trình duyệt chặn bộ nhớ: chỉ không nhớ được lựa chọn.
  }
}

// Video banner (bước 49): ảnh bìa do máy chủ vẽ sẵn (phần tử LCP) nằm dưới; video (lớp -z-10, trên ảnh, dưới lớp phủ)
// chỉ hiện khi đã phát được; nút điều khiển z-10 nằm trên phần chữ.
// Tự phát chỉ khi màn hình ≥ md, không giảm chuyển động, không tiết kiệm dữ liệu và người xem chưa từng bấm tạm dừng; bắt đầu
// tải sau khi trang đã hiện (preload="none", gọi play() sau sự kiện load). Còn lại: ảnh bìa + nút phát.
// Chặn tự phát hoặc video lỗi → giữ ảnh bìa + nút phát, không báo lỗi. Không bao giờ có tiếng.
export function HeroVideo({ src, postSlug, style }: { src: string; postSlug: string | null; style?: CSSProperties }) {
  const video = useRef<HTMLVideoElement>(null);
  const [playing, setPlaying] = useState(false);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const el = video.current;
    if (!el) return;
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    const auto = shouldAutoplay({
      wide: window.matchMedia("(min-width: 768px)").matches,
      reducedMotion: window.matchMedia("(prefers-reduced-motion: reduce)").matches,
      saveData: !!connection?.saveData,
      userPaused: readPaused(),
    });
    if (!auto) return;
    const start = () => void el.play().catch(() => undefined);
    if (document.readyState === "complete") {
      const t = window.setTimeout(start, 300);
      return () => window.clearTimeout(t);
    }
    window.addEventListener("load", start, { once: true });
    return () => window.removeEventListener("load", start);
  }, []);

  function toggle() {
    const el = video.current;
    if (!el) return;
    if (el.paused) {
      writePaused(false);
      void el.play().catch(() => undefined);
    } else {
      writePaused(true);
      el.pause();
    }
  }

  return (
    <>
      <video
        ref={video}
        src={src}
        muted
        loop
        playsInline
        preload="none"
        aria-hidden
        tabIndex={-1}
        style={style}
        onPlaying={() => (setPlaying(true), setShown(true))}
        onPause={() => setPlaying(false)}
        onError={() => (setPlaying(false), setShown(false))}
        className={`absolute inset-0 -z-10 size-full object-cover transition-opacity duration-200 ${shown ? "opacity-100" : "opacity-0"}`}
      />
      <div className="absolute right-4 bottom-4 z-10 flex flex-wrap items-center justify-end gap-2 sm:right-6">
        {postSlug && (
          <Link
            href={`/tin-tuc/${postSlug}`}
            className="inline-flex h-10 items-center rounded-full bg-hero-to/70 px-4 text-sm font-medium text-hero-foreground backdrop-blur-sm hover:bg-hero-to/85 focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:outline-none"
          >
            Xem trong bài viết
          </Link>
        )}
        <button
          type="button"
          onClick={toggle}
          // Nút chỉ có icon: tên cố định + aria-pressed (trình đọc màn hình đọc "đã nhấn" khi đang dừng), chữ gợi ý khi rê chuột.
          aria-pressed={!playing}
          aria-label="Tạm dừng video nền"
          title={playing ? "Tạm dừng" : "Phát video"}
          className="grid size-10 place-items-center rounded-full bg-hero-to/70 text-hero-foreground backdrop-blur-sm hover:bg-hero-to/85 focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:outline-none"
        >
          {playing ? <Pause className="size-4" aria-hidden /> : <Play className="size-4" aria-hidden />}
        </button>
      </div>
    </>
  );
}
