"use client";

import {
  POST_GALLERY_MAX,
  POST_GALLERY_MIN,
  POST_IMAGE_DEFAULT_LAYOUT,
  POST_IMAGE_LAYOUT_NAMES,
  POST_IMAGE_LAYOUTS,
  youtubeIdFromUrl,
  type PostImageLayout,
} from "@pvh/shared";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { MediaLibrary } from "@/features/media";
import { mediaSrc } from "@/shared/lib/media-url";
import { Button, Dialog, errorClass, Input, Select } from "@/shared/ui";
import type { GalleryImage } from "./extensions";

function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint && <span className="block text-xs text-muted">{hint}</span>}
    </label>
  );
}

function Actions({ onClose, submit }: { onClose: () => void; submit: string }) {
  return (
    <div className="flex flex-wrap justify-end gap-2 pt-1">
      <Button type="button" variant="secondary" onClick={onClose}>
        Huỷ
      </Button>
      <Button type="submit">{submit}</Button>
    </div>
  );
}

// ── Liên kết ───────────────────────────────────────────────────────────────────────────────────

export function LinkDialog({ initial, onSubmit, onClose }: { initial: string; onSubmit: (href: string) => void; onClose: () => void }) {
  const [href, setHref] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    const value = href.trim();
    if (value && !/^(https?:\/\/|mailto:)/i.test(value)) return setError("Liên kết phải bắt đầu bằng https://, http:// hoặc mailto:");
    onSubmit(value);
  }
  return (
    <Dialog open onClose={onClose} title="Chèn liên kết">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Địa chỉ" hint="Để trống rồi bấm Lưu để bỏ liên kết.">
          <Input value={href} onChange={(e) => setHref(e.target.value)} placeholder="https://" data-autofocus />
        </Field>
        {error && <p className={errorClass}>{error}</p>}
        <Actions onClose={onClose} submit="Lưu" />
      </form>
    </Dialog>
  );
}

// ── YouTube ────────────────────────────────────────────────────────────────────────────────────

export function YoutubeDialog({ onSubmit, onClose }: { onSubmit: (videoId: string) => void; onClose: () => void }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState<string | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    const id = youtubeIdFromUrl(url);
    if (!id) return setError("Chỉ nhận link video YouTube (youtube.com/watch?v=…, youtu.be/…)");
    onSubmit(id);
  }
  return (
    <Dialog open onClose={onClose} title="Chèn video YouTube" description="Trang xem bài phát video qua youtube-nocookie.com; bài chỉ lưu mã video.">
      <form onSubmit={submit} className="space-y-3">
        <Field label="Link YouTube">
          <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://www.youtube.com/watch?v=…" data-autofocus />
        </Field>
        {error && <p className={errorClass}>{error}</p>}
        <Actions onClose={onClose} submit="Chèn" />
      </form>
    </Dialog>
  );
}

// ── Ảnh có chú thích ───────────────────────────────────────────────────────────────────────────

export interface ImageAttrs {
  mediaId: string;
  src: string;
  alt: string;
  caption: string;
  layout: PostImageLayout;
}

export function ImageDialog({
  initial,
  defaultAlt,
  onSubmit,
  onClose,
}: {
  initial?: ImageAttrs;
  defaultAlt: string;
  onSubmit: (attrs: ImageAttrs) => void;
  onClose: () => void;
}) {
  const [image, setImage] = useState<ImageAttrs | null>(initial ?? null);
  const [picking, setPicking] = useState(!initial);

  if (picking || !image) {
    return (
      <Dialog open onClose={onClose} title="Chọn ảnh" size="lg">
        <MediaLibrary
          kind="IMAGE"
          onClose={onClose}
          onSelect={(m) => {
            setImage((cur) => ({ caption: "", alt: "", layout: POST_IMAGE_DEFAULT_LAYOUT, ...cur, mediaId: m.id, src: mediaSrc(m.url) }));
            setPicking(false);
          }}
        />
      </Dialog>
    );
  }

  function submit(e: FormEvent) {
    e.preventDefault();
    const caption = image!.caption.trim();
    onSubmit({ ...image!, caption, alt: image!.alt.trim() || caption || defaultAlt });
  }

  return (
    <Dialog open onClose={onClose} title={initial ? "Sửa ảnh" : "Chèn ảnh"} size="lg">
      <form onSubmit={submit} className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <div className="space-y-2">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={image.src} alt="" className="w-full rounded-xl border border-border object-cover" />
          <Button type="button" size="sm" variant="secondary" onClick={() => setPicking(true)}>
            Đổi ảnh khác
          </Button>
        </div>
        <div className="space-y-3">
          <Field label="Chú thích" hint="Hiện dưới ảnh (tuỳ chọn).">
            <Input value={image.caption} onChange={(e) => setImage({ ...image, caption: e.target.value })} maxLength={300} data-autofocus />
          </Field>
          <Field label="Mô tả ảnh (alt)" hint="Cho người dùng trình đọc màn hình; bỏ trống thì dùng chú thích hoặc tiêu đề bài.">
            <Input value={image.alt} onChange={(e) => setImage({ ...image, alt: e.target.value })} maxLength={300} />
          </Field>
          <Field label="Kiểu hiển thị" hint="Tự động: ảnh ngang rộng hết khung, ảnh vuông ở giữa, ảnh dọc đặt bên cạnh chữ (điện thoại: ảnh ở giữa).">
            <Select value={image.layout} onChange={(e) => setImage({ ...image, layout: e.target.value as PostImageLayout })}>
              {POST_IMAGE_LAYOUTS.map((l) => (
                <option key={l} value={l}>
                  {POST_IMAGE_LAYOUT_NAMES[l]}
                </option>
              ))}
            </Select>
          </Field>
          <Actions onClose={onClose} submit={initial ? "Lưu" : "Chèn ảnh"} />
        </div>
      </form>
    </Dialog>
  );
}

// ── Album ảnh ──────────────────────────────────────────────────────────────────────────────────

export interface GalleryAttrs {
  images: GalleryImage[];
  caption: string;
}

export function GalleryDialog({ initial, onSubmit, onClose }: { initial?: GalleryAttrs; onSubmit: (attrs: GalleryAttrs) => void; onClose: () => void }) {
  const [images, setImages] = useState<GalleryImage[]>(initial?.images ?? []);
  const [caption, setCaption] = useState(initial?.caption ?? "");
  const [picking, setPicking] = useState(!initial);
  const [error, setError] = useState<string | null>(null);

  if (picking) {
    return (
      <Dialog open onClose={onClose} title="Chọn ảnh cho album" size="lg">
        <MediaLibrary
          kind="IMAGE"
          multiple
          onClose={onClose}
          onSelectMany={(items) => {
            const added = items.filter((m) => !images.some((i) => i.mediaId === m.id));
            setImages([...images, ...added.map((m) => ({ mediaId: m.id, src: mediaSrc(m.url), alt: "" }))]);
            setPicking(false);
          }}
        />
      </Dialog>
    );
  }

  const move = (from: number, to: number) => {
    if (to < 0 || to >= images.length) return;
    const next = [...images];
    next.splice(to, 0, ...next.splice(from, 1));
    setImages(next);
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (images.length < POST_GALLERY_MIN || images.length > POST_GALLERY_MAX) {
      return setError(`Album cần từ ${POST_GALLERY_MIN} đến ${POST_GALLERY_MAX} ảnh`);
    }
    onSubmit({ images, caption: caption.trim() });
  }

  return (
    <Dialog open onClose={onClose} title={initial ? "Sửa album ảnh" : "Album ảnh"} size="lg">
      <form onSubmit={submit} className="space-y-3">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {images.map((img, i) => (
            <li key={img.mediaId} className="relative overflow-hidden rounded-xl border border-border">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={img.src} alt="" className="aspect-square w-full object-cover" />
              <span className="absolute left-1 top-1 grid size-6 place-items-center rounded-full bg-primary text-xs text-primary-foreground">{i + 1}</span>
              <div className="absolute right-1 top-1 flex gap-1">
                {/* Nút nhỏ trên ảnh: nền đen mờ để thấy được trên mọi ảnh (lớp phủ trên ảnh, ngoại lệ màu cố định). */}
                <button type="button" aria-label="Lên trước" onClick={() => move(i, i - 1)} className="grid size-6 place-items-center rounded-full bg-black/70 text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                  <ArrowUp className="size-3" aria-hidden />
                </button>
                <button type="button" aria-label="Xuống sau" onClick={() => move(i, i + 1)} className="grid size-6 place-items-center rounded-full bg-black/70 text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                  <ArrowDown className="size-3" aria-hidden />
                </button>
                <button type="button" aria-label="Bỏ ảnh khỏi album" onClick={() => setImages(images.filter((_, j) => j !== i))} className="grid size-6 place-items-center rounded-full bg-black/70 text-white focus-visible:ring-2 focus-visible:ring-white focus-visible:outline-none">
                  <X className="size-3" aria-hidden />
                </button>
              </div>
            </li>
          ))}
        </ol>
        <Button type="button" size="sm" variant="secondary" onClick={() => setPicking(true)}>
          Thêm ảnh
        </Button>
        <Field label="Chú thích chung" hint="Hiện dưới album (tuỳ chọn).">
          <Input value={caption} onChange={(e) => setCaption(e.target.value)} maxLength={300} />
        </Field>
        {error && <p className={errorClass}>{error}</p>}
        <Actions onClose={onClose} submit={initial ? "Lưu" : "Chèn album"} />
      </form>
    </Dialog>
  );
}

// ── Video tải lên ──────────────────────────────────────────────────────────────────────────────

export interface VideoAttrs {
  mediaId: string;
  src: string;
  caption: string;
}

export function VideoDialog({ initial, onSubmit, onClose }: { initial?: VideoAttrs; onSubmit: (attrs: VideoAttrs) => void; onClose: () => void }) {
  const [video, setVideo] = useState<VideoAttrs | null>(initial ?? null);
  if (!video) {
    return (
      <Dialog open onClose={onClose} title="Chọn video" size="lg">
        <MediaLibrary kind="VIDEO" onClose={onClose} onSelect={(m) => setVideo({ mediaId: m.id, src: mediaSrc(m.url), caption: "" })} />
      </Dialog>
    );
  }
  return (
    <Dialog open onClose={onClose} title={initial ? "Sửa video" : "Chèn video"}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSubmit({ ...video, caption: video.caption.trim() });
        }}
        className="space-y-3"
      >
        <video src={video.src} controls preload="metadata" className="w-full rounded-xl" />
        <Field label="Chú thích" hint="Hiện dưới video (tuỳ chọn).">
          <Input value={video.caption} onChange={(e) => setVideo({ ...video, caption: e.target.value })} maxLength={300} data-autofocus />
        </Field>
        <Actions onClose={onClose} submit={initial ? "Lưu" : "Chèn video"} />
      </form>
    </Dialog>
  );
}
