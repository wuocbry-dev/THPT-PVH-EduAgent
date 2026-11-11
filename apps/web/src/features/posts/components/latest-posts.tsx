import Link from "next/link";
import { formatDate } from "@/shared/lib/format";
import { getPublicPosts } from "../api/public-posts";
import { NewsCard } from "./news-card";
import { Alert, EmptyState } from "@/shared/ui";

interface Props {
  category: string;
  count: number;
  variant: "cards" | "list";
}

// Các bài mới nhất của một chuyên mục, dùng ở trang chủ (tin nổi bật, thông báo mới).
export async function LatestPosts({ category, count, variant }: Props) {
  const result = await getPublicPosts({ category, page: 1, pageSize: count });

  if (result === null) {
    return <Alert tone="warning">Không tải được dữ liệu lúc này. Hãy tải lại trang sau ít phút.</Alert>;
  }
  if (result.items.length === 0) return <EmptyState>Chưa có bài viết nào.</EmptyState>;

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
