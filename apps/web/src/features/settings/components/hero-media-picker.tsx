"use client";

import { HERO_VIDEO_MAX_BYTES, type GalleryItemDto } from "@pvh/shared";
import { Check, ImagePlus, Play, X } from "lucide-react";
import { useState } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { Alert, Button, cn, CoverImage, Dialog, ErrorState, Skeleton } from "@/shared/ui";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;

export interface PublishedMediaState {
  items: GalleryItemDto[] | null;
  error: string | null;
  retry: () => void;
}

// Ô chọn media banner trang chủ (ảnh site.hero_media_id, bước 49 thêm video site.hero_video_id): xem trước media đang chọn,
// hộp thoại lưới media của các bài đã đăng, nút bỏ chọn. Giá trị gửi đi qua ô ẩn `name` (mã media; rỗng = không chọn).
// Video quá HERO_VIDEO_MAX_BYTES bị làm mờ kèm lời nhắc nén (máy chủ cũng chặn).
export function HeroMediaPicker({
  kind,
  name,
  value,
  disabled,
  describedBy,
  media,
  onChange,
}: {
  kind: "IMAGE" | "VIDEO";
  name: string;
  value: string;
  disabled: boolean;
  describedBy?: string;
  media: PublishedMediaState;
  onChange?: (value: string) => void;
}) {
  const [selected, setSelected] = useState(value);
  const [open, setOpen] = useState(false);
  const items = media.items?.filter((i) => i.kind === kind) ?? null;
  const current = items?.find((i) => i.mediaId === selected) ?? null;
  const missing = selected !== "" && items !== null && !current;
  const isVideo = kind === "VIDEO";
  const noun = isVideo ? "video" : "ảnh";

  function choose(id: string) {
    setSelected(id);
    onChange?.(id);
  }

  return (
    <div className="space-y-3" aria-describedby={describedBy}>
      <input type="hidden" name={name} value={selected} />
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        {isVideo && current ? (
          <video src={mediaSrc(current.url)} preload="metadata" muted playsInline aria-label={`Video đang chọn, trong bài: ${current.postTitle}`} className="aspect-video w-full rounded-xl border border-border bg-black object-cover sm:w-56" />
        ) : (
          <CoverImage
            src={current && !isVideo ? mediaSrc(current.url) : null}
            alt={current ? `Ảnh banner đang chọn, trong bài: ${current.postTitle}` : ""}
            label={selected ? `${isVideo ? "Video" : "Ảnh"} đã chọn` : isVideo ? "Chưa chọn video" : "Dùng ảnh tin mới nhất"}
            className="aspect-[4/3] w-full rounded-xl border border-border sm:w-56"
          />
        )}
        <div className="space-y-2 text-sm">
          <p className="text-muted">
            {current ? (
              <>
                {isVideo ? "Video" : "Ảnh"} trong bài <span className="font-medium text-foreground">{current.postTitle}</span>
                {isVideo && <> ({mb(current.size)})</>}.
              </>
            ) : selected ? (
              `Đang tải ${noun} đã chọn…`
            ) : isVideo ? (
              "Chưa chọn video: banner hiện ảnh."
            ) : (
              "Chưa chọn: trang chủ dùng ảnh đại diện của tin mới nhất."
            )}
          </p>
          {!disabled && (
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => setOpen(true)}>
                {isVideo ? <Play className="size-4" aria-hidden /> : <ImagePlus className="size-4" aria-hidden />}
                {selected ? `Đổi ${noun}` : `Chọn ${noun}`}
              </Button>
              {selected && (
                <Button variant="ghost" size="sm" onClick={() => choose("")}>
                  <X className="size-4" aria-hidden />
                  Bỏ chọn
                </Button>
              )}
            </div>
          )}
        </div>
      </div>
      {missing && (
        <Alert tone="warning">
          {isVideo
            ? "Video đã chọn không còn nằm trong bài đã đăng nào; banner đang hiện ảnh. Hãy chọn video khác."
            : "Ảnh đã chọn không còn nằm trong bài đã đăng nào; trang chủ đang dùng ảnh của tin mới nhất. Hãy chọn ảnh khác."}
        </Alert>
      )}
      {isVideo && current && current.size > HERO_VIDEO_MAX_BYTES && (
        <Alert tone="warning">Video này nặng {mb(current.size)}, quá 20 MB nên không lưu được. Hãy nén lại 720p hoặc 1080p, 10–30 giây, không tiếng.</Alert>
      )}

      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={isVideo ? "Chọn video banner trang chủ" : "Chọn ảnh banner trang chủ"}
        description={isVideo ? "Chỉ hiện video nằm trong các bài đã đăng; video quá 20 MB bị làm mờ." : "Chỉ hiện ảnh nằm trong các bài đã đăng."}
        size="lg"
      >
        {media.error ? (
          <ErrorState message={media.error} onRetry={media.retry} />
        ) : items === null ? (
          <Skeleton variant="tiles" lines={4} label={`Đang tải ${noun}…`} />
        ) : items.length === 0 ? (
          <p className="text-sm text-muted">Chưa có bài đã đăng nào có {noun}. Hãy đăng bài kèm {noun} trước.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
            {items.map((item) => {
              const active = item.mediaId === selected;
              const tooBig = isVideo && item.size > HERO_VIDEO_MAX_BYTES;
              return (
                <li key={item.mediaId}>
                  <button
                    type="button"
                    aria-pressed={active}
                    disabled={tooBig}
                    aria-label={`Chọn ${noun} trong bài: ${item.postTitle}${tooBig ? " (quá 20 MB)" : ""}`}
                    onClick={() => {
                      choose(item.mediaId);
                      setOpen(false);
                    }}
                    className={cn(
                      "relative block w-full overflow-hidden rounded-xl border-2 transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
                      active ? "border-primary" : "border-transparent hover:border-primary-soft-border",
                    )}
                  >
                    {isVideo ? (
                      <video src={mediaSrc(item.url)} preload="metadata" muted playsInline className="aspect-[4/3] w-full bg-black object-cover" />
                    ) : (
                      <CoverImage src={mediaSrc(item.url)} label={item.postTitle} compact className="aspect-[4/3] w-full" />
                    )}
                    {active && (
                      <span className="absolute top-1.5 right-1.5 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground">
                        <Check className="size-4" aria-hidden />
                      </span>
                    )}
                    <span className="block truncate bg-surface px-2 py-1 text-left text-xs text-muted">
                      {isVideo ? `${mb(item.size)} · ` : ""}
                      {item.postTitle}
                    </span>
                    {tooBig && <span className="block bg-surface px-2 pb-1 text-left text-xs text-warning">Quá 20 MB, cần nén lại</span>}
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
