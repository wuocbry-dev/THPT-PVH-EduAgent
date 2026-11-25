"use client";

import { arrangeMosaic, imageRatio, imageShape, type GalleryItemDto, type MosaicTile } from "@pvh/shared";
import { ExternalLink, Play } from "lucide-react";
import Link from "next/link";
import { useState, type CSSProperties } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { buttonStyles, cn, CoverImage, ImageLightbox } from "@/shared/ui";

// Bước 50 – ô của lưới "Khoảnh khắc ở trường" theo khuôn `mosaicTemplate` (lấp kín 4 × 2, điện thoại 2 cột).
// Viết nguyên văn để Tailwind quét được; `frame` là tỉ lệ rộng/cao gần đúng của ô (để chọn cắt hay nền mờ).
const TILE: Record<MosaicTile, { className: string; frame: number }> = {
  full: { className: "col-span-2 row-span-2 md:col-span-4", frame: 2.1 },
  big: { className: "col-span-2 row-span-2", frame: 1 },
  wide: { className: "col-span-2", frame: 2.1 },
  small: { className: "", frame: 1 },
};
// Video không có kích thước: ô 16:9 trong hàng đều.
const VIDEO_RATIO = 16 / 9;
const FALLBACK_RATIO = 4 / 3;

const tile =
  "group block size-full overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card) transition-[border-color,box-shadow] duration-200 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

const alt = (item: GalleryItemDto) => `Ảnh trong bài: ${item.postTitle}`;

// Ảnh của các bài đã đăng (bước 49): bấm ảnh để xem lớn (← → chuyển ảnh, Esc đóng, trả focus về ảnh vừa bấm), có liên kết
// tới bài. `grid` cho trang Thư viện ảnh – hàng đều không cắt (`.photo-rows`, cùng kiểu album trong bài; video vẫn dẫn
// tới bài), `mosaic` cho khối "Khoảnh khắc ở trường" trên trang chủ (khuôn theo số ảnh, ảnh dọc vào ô lớn).
export function PhotoGallery({ items, layout = "grid" }: { items: GalleryItemDto[]; layout?: "grid" | "mosaic" }) {
  const mosaic = layout === "mosaic";
  const placed = mosaic
    ? arrangeMosaic(
        items.filter((i) => i.kind === "IMAGE"),
        (i) => imageShape(i.width, i.height),
      )
    : items.map((item) => ({ item, tile: null }));
  const photos = placed.map((p) => p.item).filter((i) => i.kind === "IMAGE");
  const [open, setOpen] = useState<number | null>(null);

  return (
    <>
      <ul className={mosaic ? "grid auto-rows-[8.5rem] grid-flow-dense grid-cols-2 gap-4 sm:auto-rows-[10rem] md:auto-rows-[11rem] md:grid-cols-4" : "photo-rows"}>
        {placed.map(({ item, tile: kind }) => {
          const ratio = item.kind === "VIDEO" ? VIDEO_RATIO : (imageRatio(item.width, item.height) ?? FALLBACK_RATIO);
          const style = mosaic ? undefined : ({ "--ar": ratio.toFixed(4) } as CSSProperties);
          return (
            <li key={item.url} className={kind ? TILE[kind].className : undefined} style={style}>
              {item.kind === "VIDEO" ? (
                <Link href={`/tin-tuc/${item.postSlug}`} className={cn(tile, "relative")} aria-label={`Video trong bài: ${item.postTitle}`}>
                  {/* Chỉ tải siêu dữ liệu để hiện khung hình đầu; bấm vào để mở bài và xem video. */}
                  <video src={mediaSrc(item.url)} preload="metadata" muted playsInline aria-hidden className="size-full bg-black object-cover" />
                  {/* Nhãn trên khung hình video: nền đen mờ cố định để chữ trắng luôn đọc được (ngoại lệ lớp phủ trên ảnh/video). */}
                  <span className="absolute top-2 left-2 inline-flex items-center gap-1 rounded-full bg-black/70 px-2 py-0.5 text-xs text-white">
                    <Play className="size-3" aria-hidden />
                    Video
                  </span>
                </Link>
              ) : (
                <button
                  type="button"
                  onClick={() => setOpen(photos.indexOf(item))}
                  aria-label={`Xem lớn ảnh trong bài: ${item.postTitle}`}
                  className={cn(tile, "text-left")}
                >
                  <CoverImage
                    src={mediaSrc(item.url)}
                    alt={alt(item)}
                    label={item.postTitle}
                    compact
                    width={item.width}
                    height={item.height}
                    // Hàng đều: khung đúng tỉ lệ ảnh nên không cắt; lưới khảm: khung cố định, ảnh lệch khung có nền mờ.
                    frame={kind ? TILE[kind].frame : undefined}
                    className="size-full transition-transform duration-200 group-hover:scale-[1.03] motion-reduce:transform-none"
                  />
                </button>
              )}
            </li>
          );
        })}
      </ul>

      <ImageLightbox
        shots={photos.map((p) => ({ src: mediaSrc(p.url), alt: alt(p) }))}
        index={open}
        onIndexChange={setOpen}
        onClose={() => setOpen(null)}
        title={open !== null && photos[open] ? alt(photos[open]) : "Ảnh"}
        extra={(_, index) => (
          <Link href={`/tin-tuc/${photos[index]!.postSlug}`} className={buttonStyles({ variant: "ghost" })}>
            <ExternalLink className="size-4" aria-hidden />
            Mở bài viết
          </Link>
        )}
      />
    </>
  );
}
