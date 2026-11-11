import { Play } from "lucide-react";
import Link from "next/link";
import { mediaSrc } from "@/shared/lib/media-url";
import { getGallery } from "../api/get-gallery";
import { CoverImage, EmptyState } from "@/shared/ui";

// F06 – thư viện ảnh: ảnh của các bài đã đăng, bấm vào để mở bài. Đọc dữ liệu có cache nên đặt trong <Suspense>.
// Ảnh lỗi (tệp không còn trên kho) hiện ảnh thay thế ô li, không hiện biểu tượng ảnh vỡ.
export async function GalleryGrid() {
  const items = await getGallery();

  if (items === null) {
    return <p className="text-sm text-muted">Không tải được thư viện ảnh lúc này, vui lòng thử lại sau.</p>;
  }
  if (items.length === 0) return <EmptyState title="Chưa có ảnh hay video">Ảnh trong các bài đã đăng sẽ hiện ở đây.</EmptyState>;

  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((item) => (
        <li key={item.url}>
          <Link
            href={`/tin-tuc/${item.postSlug}`}
            className="group block overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card) transition-[border-color,box-shadow] duration-200 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            {item.kind === "VIDEO" ? (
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
            ) : (
              <span className="block overflow-hidden">
                <CoverImage
                  src={mediaSrc(item.url)}
                  alt={`Ảnh trong bài: ${item.postTitle}`}
                  label={item.postTitle}
                  compact
                  className="aspect-square w-full transition-transform duration-300 group-hover:scale-[1.03]"
                />
              </span>
            )}
            <span className="block truncate px-3 py-2 text-xs text-muted">{item.postTitle}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
