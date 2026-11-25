"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { ImageLightbox, type LightboxShot } from "@/shared/ui";
import { renderRichHtml } from "./render-rich-html";

type Size = { width: number; height: number };

// Nội dung bài (HTML đã lọc ở server). Bước 50: bấm ảnh (ảnh đơn hoặc ảnh trong album) mở hộp xem lớn dùng chung
// (`ImageLightbox`): album thì ← → chuyển trong album. `measure` (xem trước của trình soạn): ảnh chưa có kích thước từ API
// được đo trong trình duyệt (naturalWidth/naturalHeight) để kiểu "Tự động" hiện đúng như sau khi lưu.
export function RichContent({ html, measure = false }: { html: string; measure?: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  const [view, setView] = useState<{ shots: LightboxShot[]; index: number } | null>(null);
  const [measured, setMeasured] = useState<ReadonlyMap<string, Size>>(() => new Map());

  useEffect(() => {
    const el = root.current;
    if (!measure || !el) return;
    const record = (img: HTMLImageElement) => {
      const src = img.getAttribute("src");
      if (!src || !img.naturalWidth || !img.naturalHeight) return;
      setMeasured((cur) => (cur.has(src) ? cur : new Map(cur).set(src, { width: img.naturalWidth, height: img.naturalHeight })));
    };
    const pending = [...el.querySelectorAll<HTMLImageElement>("img:not([width])")];
    const onLoad = (e: Event) => record(e.target as HTMLImageElement);
    for (const img of pending) {
      if (img.complete) record(img);
      else img.addEventListener("load", onLoad);
    }
    return () => pending.forEach((img) => img.removeEventListener("load", onLoad));
  }, [html, measure, measured]);

  const open = useCallback((target: EventTarget) => {
    const img = (target as HTMLElement).closest?.("figure.gallery img, figure.img img");
    if (!(img instanceof HTMLImageElement)) return false;
    const group = img.closest("figure.gallery") ? [...img.closest("figure")!.querySelectorAll("img")] : [img];
    const caption = img.closest("figure")?.querySelector("figcaption")?.textContent?.trim() || undefined;
    const shots = group.map((i) => ({ src: i.currentSrc || i.src, alt: i.alt, caption }));
    setView({ shots, index: Math.max(0, group.indexOf(img)) });
    return true;
  }, []);

  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if ((e.key === "Enter" || e.key === " ") && open(e.target)) e.preventDefault();
  }

  return (
    <>
      {/* Nội dung đã được server lọc XSS khi lưu; chỉ thêm iframe YouTube từ id đã kiểm, khung cuộn bảng, lớp bố cục ảnh. */}
      <div
        ref={root}
        className="rich-content leading-relaxed"
        onClick={(e: MouseEvent<HTMLDivElement>) => open(e.target)}
        onKeyDown={onKeyDown}
        dangerouslySetInnerHTML={{ __html: renderRichHtml(html, measure ? measured : undefined) }}
      />
      <ImageLightbox
        shots={view?.shots ?? []}
        index={view ? view.index : null}
        onIndexChange={(index) => setView((v) => (v ? { ...v, index } : v))}
        onClose={() => setView(null)}
        title={view && view.shots.length > 1 ? "Album ảnh" : "Xem ảnh"}
      />
    </>
  );
}
