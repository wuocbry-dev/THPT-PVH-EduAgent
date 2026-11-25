"use client";

import type { GalleryItemDto } from "@pvh/shared";
import { ChevronLeft, ChevronRight, ExternalLink, Play } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { buttonStyles, cn, CoverImage, Dialog } from "@/shared/ui";

// Ô của lưới so le trang chủ (lặp theo chu kỳ 9 ảnh). Viết nguyên văn để Tailwind quét được.
const MOSAIC = [
  "col-span-2 row-span-2",
  "",
  "",
  "row-span-2",
  "",
  "col-span-2",
  "",
  "",
  "",
];

const tile =
  "group block size-full overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card) transition-[border-color,box-shadow] duration-200 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

// Ảnh của các bài đã đăng (bước 49): bấm ảnh để xem lớn (← → chuyển ảnh, Esc đóng, trả focus về ảnh vừa bấm), có liên kết
// tới bài. `grid` cho trang Thư viện ảnh (video vẫn dẫn tới bài), `mosaic` cho khối "Khoảnh khắc ở trường" trên trang chủ.
export function PhotoGallery({ items, layout = "grid" }: { items: GalleryItemDto[]; layout?: "grid" | "mosaic" }) {
  const photos = items.filter((i) => i.kind === "IMAGE");
  const [open, setOpen] = useState<number | null>(null);
  const current = open === null ? null : photos[open];

  useEffect(() => {
    if (open === null) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") setOpen((i) => (i === null ? i : (i + 1) % photos.length));
      if (e.key === "ArrowLeft") setOpen((i) => (i === null ? i : (i - 1 + photos.length) % photos.length));
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, photos.length]);

  const mosaic = layout === "mosaic";
  return (
    <>
      <ul
        className={
          mosaic
            ? "grid auto-rows-[8.5rem] grid-cols-2 gap-3 sm:auto-rows-[10rem] md:grid-cols-4 md:auto-rows-[11rem]"
            : "grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4"
        }
      >
        {items.map((item, index) => {
          const photoIndex = photos.indexOf(item);
          return (
            <li key={item.url} className={mosaic ? MOSAIC[index % MOSAIC.length] : undefined}>
              {item.kind === "VIDEO" ? (
                <Link href={`/tin-tuc/${item.postSlug}`} className={tile}>
                  <span className="relative block">
                    {/* Chỉ tải siêu dữ liệu để hiện khung hình đầu; bấm vào để mở bài và xem video. */}
                    <video
                      src={mediaSrc(item.url)}
                      preload="metadata"
                      muted
                      playsInline
                      aria-label={`Video trong bài: ${item.postTitle}`}
                      className="aspect-square w-full bg-black object-cover"
                    />
                    {/* Nhãn trên khung hình video: nền đen mờ cố định để chữ trắng luôn đọc được (ngoại lệ lớp phủ trên ảnh/video). */}
                    <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-xs text-white">
                      <Play className="size-3" aria-hidden />
                      Video
                    </span>
                  </span>
                  <span className="block truncate px-3 py-2 text-xs text-muted">{item.postTitle}</span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpen(photoIndex)}
                  aria-label={`Xem lớn ảnh trong bài: ${item.postTitle}`}
                  className={cn(tile, "text-left")}
                >
                  <span className={cn("block overflow-hidden", mosaic && "h-full")}>
                    <CoverImage
                      src={mediaSrc(item.url)}
                      alt={`Ảnh trong bài: ${item.postTitle}`}
                      label={item.postTitle}
                      compact
                      className={cn(
                        "w-full transition-transform duration-200 group-hover:scale-[1.03] motion-reduce:transform-none",
                        mosaic ? "h-full" : "aspect-square",
                      )}
                    />
                  </span>
                  {!mosaic && <span className="block truncate px-3 py-2 text-xs text-muted">{item.postTitle}</span>}
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <Dialog
        open={current !== null}
        onClose={() => setOpen(null)}
        size="lg"
        title={current ? `Ảnh trong bài: ${current.postTitle}` : "Ảnh"}
        description={photos.length > 1 && open !== null ? `Ảnh ${open + 1}/${photos.length} – dùng phím ← → để chuyển ảnh, Esc để đóng.` : undefined}
        footer={
          current && (
            <>
              <Link href={`/tin-tuc/${current.postSlug}`} className={buttonStyles({ variant: "ghost" })}>
                <ExternalLink className="size-4" aria-hidden />
                Mở bài viết
              </Link>
              {photos.length > 1 && (
                <>
                  <button
                    type="button"
                    onClick={() => setOpen((i) => (i === null ? i : (i - 1 + photos.length) % photos.length))}
                    className={buttonStyles({ variant: "secondary" })}
                  >
                    <ChevronLeft className="size-4" aria-hidden />
                    Ảnh trước
                  </button>
                  <button
                    type="button"
                    data-autofocus
                    onClick={() => setOpen((i) => (i === null ? i : (i + 1) % photos.length))}
                    className={buttonStyles({ variant: "secondary" })}
                  >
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
          // Xem lớn giữ nguyên tỉ lệ ảnh (object-contain), khác CoverImage luôn cắt phủ kín khung.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            key={current.url}
            src={mediaSrc(current.url)}
            alt={`Ảnh trong bài: ${current.postTitle}`}
            className="mx-auto max-h-[70vh] w-auto max-w-full rounded-xl bg-primary-soft object-contain"
          />
        )}
      </Dialog>
    </>
  );
}
