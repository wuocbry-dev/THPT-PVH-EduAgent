"use client";

import { useState } from "react";
import { cn } from "@/shared/ui";

// Khung MÔ PHỎNG bài trên Facebook/Zalo để người soạn hình dung (không phải giao diện thật, không dùng logo thương hiệu).
const CUT = 240;

function Images({ urls }: { urls: string[] }) {
  if (urls.length === 0) return <div className="flex aspect-[4/5] items-center justify-center bg-surface-muted text-sm text-muted">Chưa có ảnh thẻ</div>;
  const [first, ...rest] = urls;
  return (
    <div className="grid gap-0.5">
      {/* eslint-disable-next-line @next/next/no-img-element -- ảnh trong kho của hệ thống, kích thước đã biết (4:5) */}
      <img src={first} alt="Ảnh thẻ của bài" className="aspect-[4/5] w-full object-cover" />
      {rest.length > 0 && (
        <div className={cn("grid gap-0.5", rest.length === 1 ? "grid-cols-1" : rest.length === 2 ? "grid-cols-2" : "grid-cols-3")}>
          {rest.map((url) => (
            // eslint-disable-next-line @next/next/no-img-element -- ảnh thật của bài, chỉ để xem trước
            <img key={url} src={url} alt="" className="aspect-square w-full object-cover" />
          ))}
        </div>
      )}
    </div>
  );
}

function LongText({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  if (!text) return <p className="text-sm text-muted">Chưa có nội dung.</p>;
  const long = text.length > CUT;
  return (
    <p className="text-sm whitespace-pre-line break-words">
      {open || !long ? text : `${text.slice(0, CUT).trimEnd()}… `}
      {long && !open && (
        <button type="button" className="font-semibold text-muted hover:underline" onClick={() => setOpen(true)}>
          Xem thêm
        </button>
      )}
    </p>
  );
}

export function FacebookPreview({ pageName, when, text, images }: { pageName: string; when: string; text: string; images: string[] }) {
  return (
    <figure className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm" aria-label="Xem trước bài Facebook (mô phỏng)">
      <figcaption className="flex items-center gap-2 px-4 pt-3">
        <span aria-hidden className="flex size-9 items-center justify-center rounded-full bg-navy text-sm font-bold text-navy-foreground">
          PVH
        </span>
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold">{pageName}</span>
          <span className="block text-xs text-muted">{when} · Facebook</span>
        </span>
      </figcaption>
      <div className="px-4 py-3">
        <LongText text={text} />
      </div>
      <Images urls={images} />
    </figure>
  );
}

export function ZaloPreview({ title, text, image }: { title: string; text: string; image: string | null }) {
  return (
    <figure className="overflow-hidden rounded-2xl border border-border bg-surface shadow-sm" aria-label="Xem trước bài Zalo (mô phỏng)">
      {image ? (
        // eslint-disable-next-line @next/next/no-img-element -- ảnh thẻ trong kho của hệ thống
        <img src={image} alt="Ảnh thẻ của bài" className="aspect-[4/5] w-full object-cover" />
      ) : (
        <div className="flex aspect-[4/5] items-center justify-center bg-surface-muted text-sm text-muted">Chưa có ảnh thẻ</div>
      )}
      <figcaption className="space-y-2 px-4 py-3">
        <span className="block text-xs font-semibold uppercase tracking-wide text-muted">Zalo · đăng tay</span>
        <span className="block text-base font-semibold">{title || "Chưa có tiêu đề"}</span>
        <LongText text={text} />
      </figcaption>
    </figure>
  );
}
