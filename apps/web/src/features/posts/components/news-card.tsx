import type { PublicPostSummaryDto } from "@pvh/shared";
import Link from "next/link";
import { formatDate } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { CoverImage } from "@/shared/ui";

// Thẻ tin: ảnh đại diện (không có hoặc ảnh lỗi thì ảnh thay thế giấy ô li + tên chuyên mục), chuyên mục, ngày đăng,
// tiêu đề, trích đoạn. Cả thẻ bấm được (liên kết ở tiêu đề phủ cả thẻ), thẻ nhích lên nhẹ khi rê chuột.
// Bước 50: khung ảnh 16:9 cố định (ảnh dọc hiện trọn trên nền mờ); thẻ cao bằng hàng (h-full); `lead` = tin lớn của khối
// "Tin nổi bật" (tiêu đề và trích tối đa 2 dòng).
export function NewsCard({ post, lead = false }: { post: PublicPostSummaryDto; lead?: boolean }) {
  return (
    <article className="group relative flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card) transition-[transform,box-shadow,border-color] duration-200 hover:-translate-y-0.5 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-within:ring-2 focus-within:ring-accent">
      <div className="overflow-hidden">
        <CoverImage
          src={post.thumbnailUrl ? mediaSrc(post.thumbnailUrl) : null}
          label={post.categoryName ?? "Tin tức"}
          width={post.thumbnailWidth}
          height={post.thumbnailHeight}
          frame={16 / 9}
          className="aspect-video w-full transition-transform duration-300 group-hover:scale-[1.02]"
        />
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
          {post.categoryName && <span className="font-semibold text-primary">{post.categoryName}</span>}
          <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time>
        </p>
        <h3 className={lead ? "line-clamp-2 text-xl leading-snug font-semibold text-navy sm:text-2xl" : "text-lg leading-snug font-semibold text-navy"}>
          <Link href={`/tin-tuc/${post.slug}`} className="after:absolute after:inset-0 focus-visible:outline-none">
            {post.title}
          </Link>
        </h3>
        {post.excerpt && <p className={lead ? "line-clamp-2 text-muted" : "line-clamp-3 text-sm text-muted"}>{post.excerpt}</p>}
      </div>
    </article>
  );
}
