"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useEffect, useRef, useState, type MouseEvent } from "react";
import { renderRichHtml } from "./render-rich-html";

interface Shot {
  src: string;
  alt: string;
}

// Nội dung bài (HTML đã lọc ở server). Bấm ảnh trong album mở xem lớn (lightbox): phím mũi tên chuyển ảnh, Esc đóng.
export function RichContent({ html }: { html: string }) {
  const [view, setView] = useState<{ shots: Shot[]; index: number } | null>(null);

  function onClick(e: MouseEvent<HTMLDivElement>) {
    const img = (e.target as HTMLElement).closest("figure.gallery img");
    if (!(img instanceof HTMLImageElement)) return;
    const shots = [...img.closest("figure")!.querySelectorAll("img")].map((i) => ({ src: i.currentSrc || i.src, alt: i.alt }));
    setView({ shots, index: shots.findIndex((s) => s.src === (img.currentSrc || img.src)) });
  }

  return (
    <>
      {/* Nội dung đã được server lọc XSS khi lưu; chỉ thêm iframe YouTube từ id đã kiểm và khung cuộn bảng. */}
      <div className="rich-content leading-relaxed" onClick={onClick} dangerouslySetInnerHTML={{ __html: renderRichHtml(html) }} />
      {view && <Lightbox shots={view.shots} start={Math.max(0, view.index)} onClose={() => setView(null)} />}
    </>
  );
}

function Lightbox({ shots, start, onClose }: { shots: Shot[]; start: number; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [index, setIndex] = useState(start);
  const go = (step: number) => setIndex((i) => (i + step + shots.length) % shots.length);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = "";
    };
  }, []);

  const shot = shots[index];
  return (
    // Lớp phủ đen trên ảnh: ngoại lệ màu cố định của bước 29 (ảnh hiển thị đúng màu ở cả chế độ sáng/tối).
    <dialog
      ref={ref}
      aria-label={`Ảnh ${index + 1}/${shots.length}`}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onKeyDown={(e) => {
        if (e.key === "ArrowRight") go(1);
        if (e.key === "ArrowLeft") go(-1);
      }}
      onClick={(e) => e.target === ref.current && onClose()}
      className="m-0 h-dvh max-h-none w-screen max-w-none bg-black/90 p-0 text-white backdrop:bg-black/80"
    >
      <figure className="flex h-full flex-col items-center justify-center gap-3 p-4">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={shot.src} alt={shot.alt} className="max-h-[80dvh] max-w-full rounded-xl object-contain" />
        <figcaption className="text-sm">
          {shot.alt} · {index + 1}/{shots.length}
        </figcaption>
      </figure>
      <button type="button" aria-label="Đóng" onClick={onClose} className="absolute right-4 top-4 rounded-full bg-white/10 p-2 hover:bg-white/20">
        <X className="size-5" aria-hidden />
      </button>
      {shots.length > 1 && (
        <>
          <button type="button" aria-label="Ảnh trước" onClick={() => go(-1)} className="absolute left-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20">
            <ChevronLeft className="size-6" aria-hidden />
          </button>
          <button type="button" aria-label="Ảnh sau" onClick={() => go(1)} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full bg-white/10 p-2 hover:bg-white/20">
            <ChevronRight className="size-6" aria-hidden />
          </button>
        </>
      )}
    </dialog>
  );
}
