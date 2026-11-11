"use client";

import type { GalleryItemDto } from "@pvh/shared";
import { Check, ImagePlus, X } from "lucide-react";
import { useEffect, useState } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { Alert, Button, cn, CoverImage, Dialog, ErrorState, Skeleton } from "@/shared/ui";
import { getPublishedImages } from "../api/settings-api";

// Ô chọn ảnh banner trang chủ (khoá site.hero_media_id): xem trước ảnh đang chọn, hộp thoại lưới ảnh của các bài đã đăng,
// nút bỏ chọn. Giá trị gửi đi qua ô ẩn `name` (mã media; chuỗi rỗng = dùng ảnh tin mới nhất).
export function HeroImagePicker({ name, value, disabled, describedBy }: { name: string; value: string; disabled: boolean; describedBy?: string }) {
  const [selected, setSelected] = useState(value);
  const [images, setImages] = useState<GalleryItemDto[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  // Chỉ đặt state trong callback bất đồng bộ (gọi được từ effect); Thử lại thì xoá lỗi cũ trước.
  function fetchImages() {
    getPublishedImages()
      .then(setImages)
      .catch((err) => setError(err instanceof Error ? err.message : String(err)));
  }
  useEffect(fetchImages, []);
  const retry = () => {
    setError(null);
    fetchImages();
  };

  const current = images?.find((i) => i.mediaId === selected) ?? null;
  const missing = selected !== "" && images !== null && !current;

  return (
    <div className="space-y-3" aria-describedby={describedBy}>
      <input type="hidden" name={name} value={selected} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <CoverImage
          src={current ? mediaSrc(current.url) : null}
          alt={current ? `Ảnh banner đang chọn, trong bài: ${current.postTitle}` : ""}
          label={selected ? "Ảnh đã chọn" : "Dùng ảnh tin mới nhất"}
          className="aspect-[4/3] w-full rounded-xl border border-border sm:w-56"
        />
        <div className="space-y-2 text-sm">
          <p className="text-muted">
            {current ? (
              <>
                Ảnh trong bài <span className="font-medium text-foreground">{current.postTitle}</span>.
              </>
            ) : selected ? (
              "Đang tải ảnh đã chọn…"
            ) : (
              "Chưa chọn: trang chủ dùng ảnh đại diện của tin mới nhất."
            )}
          </p>
          {!disabled && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
                <ImagePlus className="size-4" aria-hidden />
                {selected ? "Đổi ảnh" : "Chọn ảnh"}
              </Button>
              {selected && (
                <Button variant="ghost" size="sm" onClick={() => setSelected("")}>
                  <X className="size-4" aria-hidden />
                  Bỏ chọn
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      {missing && (
        <Alert tone="warning">Ảnh đã chọn không còn nằm trong bài đã đăng nào; trang chủ đang dùng ảnh của tin mới nhất. Hãy chọn ảnh khác.</Alert>
      )}

      <Dialog open={open} onClose={() => setOpen(false)} title="Chọn ảnh banner trang chủ" description="Chỉ hiện ảnh nằm trong các bài đã đăng." size="lg">
        {error ? (
          <ErrorState message={error} onRetry={retry} />
        ) : images === null ? (
          <Skeleton variant="tiles" lines={4} label="Đang tải ảnh…" />
        ) : images.length === 0 ? (
          <p className="text-sm text-muted">Chưa có bài đã đăng nào có ảnh. Hãy đăng bài kèm ảnh trước.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {images.map((img) => {
              const active = img.mediaId === selected;
              return (
                <li key={img.mediaId}>
                  <button
                    type="button"
                    aria-pressed={active}
                    aria-label={`Chọn ảnh trong bài: ${img.postTitle}`}
                    onClick={() => {
                      setSelected(img.mediaId);
                      setOpen(false);
                    }}
                    className={cn(
                      "relative block w-full overflow-hidden rounded-xl border-2 transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                      active ? "border-primary" : "border-transparent hover:border-primary-soft-border",
                    )}
                  >
                    <CoverImage src={mediaSrc(img.url)} label={img.postTitle} compact className="aspect-[4/3] w-full" />
                    {active && (
                      <span className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground">
                        <Check className="size-4" aria-hidden />
                      </span>
                    )}
                    <span className="block truncate bg-surface px-2 py-1 text-left text-xs text-muted">{img.postTitle}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </Dialog>
    </div>
  );
}
