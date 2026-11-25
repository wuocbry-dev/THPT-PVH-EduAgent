import type { PublicPostSummaryDto } from "@pvh/shared";
import Link from "next/link";
import { formatDate } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { CoverImage } from "@/shared/ui";

// Bài liên quan cuối trang (tối đa 5 bài cùng chuyên mục, do API chọn), có ảnh nhỏ.
export function RelatedPosts({ posts }: { posts: PublicPostSummaryDto[] }) {
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="bai-lien-quan" className="space-y-3">
      <h2 id="bai-lien-quan" className="text-lg font-semibold text-navy">
        Bài liên quan
      </h2>
      <ul className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card)">
        {posts.map((p) => (
          <li key={p.id}>
            <Link href={`/tin-tuc/${p.slug}`} className="flex items-center gap-3 p-3 transition-colors duration-150 hover:bg-surface-muted focus-visible:bg-surface-muted focus-visible:outline-none">
              <CoverImage
                src={p.thumbnailUrl ? mediaSrc(p.thumbnailUrl) : null}
                label={p.categoryName}
                compact
                width={p.thumbnailWidth}
                height={p.thumbnailHeight}
                frame={16 / 9}
                className="aspect-video w-24 shrink-0 rounded-xl"
              />
              <span className="min-w-0">
                <span className="line-clamp-2 font-medium leading-snug text-foreground">{p.title}</span>
                <time dateTime={p.publishedAt} className="mt-0.5 block text-xs text-muted">
                  {formatDate(p.publishedAt)}
                </time>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
