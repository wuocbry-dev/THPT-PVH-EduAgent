import Link from "next/link";
import { formatDate } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { getPublicPosts } from "../api/public-posts";
import { NewsCard } from "./news-card";
import { Alert, CoverImage, EmptyState } from "@/shared/ui";

interface Props {
  category: string;
  count: number;
  // magazine (bước 49): một tin ảnh lớn + 2–4 tin nhỏ có ảnh thu nhỏ (khối "Tin nổi bật" của trang chủ).
  variant: "cards" | "list" | "magazine";
}

// Các bài mới nhất của một chuyên mục, dùng ở trang chủ (tin nổi bật, thông báo mới).
export async function LatestPosts({ category, count, variant }: Props) {
  const result = await getPublicPosts({ category, page: 1, pageSize: count });

  if (result === null) {
    return <Alert tone="warning">Không tải được dữ liệu lúc này. Hãy tải lại trang sau ít phút.</Alert>;
  }
  if (result.items.length === 0) return <EmptyState>Chưa có bài viết nào.</EmptyState>;

  // Bước 50: hai cột thẳng đáy – cột phải là lưới các hàng giãn đều (auto-rows-fr) cao bằng tin lớn bên trái.
  if (variant === "magazine") {
    const [lead, ...rest] = result.items;
    return (
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <NewsCard post={lead!} lead />
        {rest.length > 0 && (
          <ul className="grid auto-rows-fr gap-4">
            {rest.map((post) => (
              <li key={post.id} className="min-h-0">
                <Link
                  href={`/tin-tuc/${post.slug}`}
                  className="group grid h-full grid-cols-[7.5rem_1fr] items-center gap-3 overflow-hidden rounded-2xl border border-border bg-surface p-2 shadow-(--shadow-card) transition-[border-color,box-shadow] duration-200 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none sm:grid-cols-[9rem_1fr]"
                >
                  <span className="block overflow-hidden rounded-xl">
                    <CoverImage
                      src={post.thumbnailUrl ? mediaSrc(post.thumbnailUrl) : null}
                      label={post.categoryName ?? "Tin tức"}
                      compact
                      width={post.thumbnailWidth}
                      height={post.thumbnailHeight}
                      frame={4 / 3}
                      className="aspect-[4/3] w-full transition-transform duration-200 group-hover:scale-[1.03] motion-reduce:transform-none"
                    />
                  </span>
                  <span className="flex min-w-0 flex-col justify-center gap-1 py-1 pr-2">
                    <time dateTime={post.publishedAt} className="text-xs text-muted tabular-nums">
                      {formatDate(post.publishedAt)}
                    </time>
                    <span className="line-clamp-2 font-semibold leading-snug text-navy">{post.title}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  if (variant === "cards") {
    return (
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {result.items.map((post) => (
          <li key={post.id} className="contents">
            <NewsCard post={post} />
          </li>
        ))}
      </ul>
    );
  }
  return (
    <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card)">
      {result.items.map((post) => (
        <li key={post.id}>
          <Link
            href={`/tin-tuc/${post.slug}`}
            className="grid grid-cols-[5.5rem_1fr] items-baseline gap-4 px-4 py-3 transition-colors duration-150 hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none sm:grid-cols-[7rem_1fr]"
          >
            <time dateTime={post.publishedAt} className="text-sm text-muted tabular-nums">
              {formatDate(post.publishedAt)}
            </time>
            <span className="font-medium text-foreground">{post.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
