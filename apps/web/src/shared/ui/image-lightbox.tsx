"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, type ReactNode } from "react";
import { buttonStyles } from "./button";
import { Dialog } from "./dialog";

export interface LightboxShot {
  src: string;
  alt: string;
  caption?: string;
}

// Bước 50 – hộp xem ảnh lớn dùng chung (ảnh trong bài, album, Thư viện ảnh, Khoảnh khắc ở trường). Dựng bằng `Dialog`
// (<dialog> showModal, nằm ở top layer; trong <main> công khai không dùng position: fixed vì khung `container-type`).
// Ảnh gốc, không cắt (object-contain); ← → chuyển ảnh, Esc đóng, đóng xong trả focus về ảnh vừa bấm (Dialog lo).
export function ImageLightbox({
  shots,
  index,
  onIndexChange,
  onClose,
  title = "Xem ảnh",
  extra,
}: {
  shots: readonly LightboxShot[];
  // null = đóng.
  index: number | null;
  onIndexChange: (index: number) => void;
  onClose: () => void;
  title?: string;
  // Nút thêm ở chân hộp (vd. "Mở bài viết" ở Thư viện ảnh).
  extra?: (shot: LightboxShot, index: number) => ReactNode;
}) {
  const count = shots.length;
  const current = index === null ? null : (shots[index] ?? null);
  const go = (step: number) => index !== null && onIndexChange((index + step + count) % count);

  useEffect(() => {
    if (index === null || count < 2) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") onIndexChange((index + 1) % count);
      if (e.key === "ArrowLeft") onIndexChange((index - 1 + count) % count);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [index, count, onIndexChange]);

  return (
    <Dialog
      open={current !== null}
      onClose={onClose}
      size="lg"
      title={title}
      description={count > 1 && index !== null ? `Ảnh ${index + 1}/${count} – dùng phím ← → để chuyển ảnh, Esc để đóng.` : undefined}
      footer={
        current && (
          <>
            {extra?.(current, index!)}
            {count > 1 && (
              <>
                <button type="button" onClick={() => go(-1)} className={buttonStyles({ variant: "secondary" })}>
                  <ChevronLeft className="size-4" aria-hidden />
                  Ảnh trước
                </button>
                <button type="button" data-autofocus onClick={() => go(1)} className={buttonStyles({ variant: "secondary" })}>
                  Ảnh sau
                  <ChevronRight className="size-4" aria-hidden />
                </button>
              </>
            )}
          </>
        )
      }
    >
      {current && (
        <figure className="space-y-2">
          {/* Ảnh gốc, giữ nguyên tỉ lệ; nền nhạt cho ảnh trong suốt/đang tải. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            key={current.src}
            src={current.src}
            alt={current.alt}
            className="mx-auto max-h-[70dvh] w-auto max-w-full rounded-xl bg-primary-soft object-contain"
          />
          {current.caption && <figcaption className="text-center text-sm text-muted italic">{current.caption}</figcaption>}
        </figure>
      )}
    </Dialog>
  );
}
