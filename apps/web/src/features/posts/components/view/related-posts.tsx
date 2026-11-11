import type { PublicPostSummaryDto } from "@pvh/shared";
import Link from "next/link";
import { formatDate } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";

// Bài liên quan cuối trang (tối đa 5 bài cùng chuyên mục, do API chọn), có ảnh nhỏ.
export function RelatedPosts({ posts }: { posts: PublicPostSummaryDto[] }) {
  if (posts.length === 0) return null;
  return (
    <section aria-labelledby="bai-lien-quan" className="space-y-3">
      <h2 id="bai-lien-quan" className="text-lg font-semibold text-navy">
        Bài liên quan
      </h2>
      <ul className="divide-y divide-border rounded-2xl border border-border bg-surface shadow-sm">
        {posts.map((p) => (
          <li key={p.id}>
            <Link href={`/tin-tuc/${p.slug}`} className="flex items-center gap-3 p-3 hover:bg-primary-soft">
              {p.thumbnailUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={mediaSrc(p.thumbnailUrl)} alt="" loading="lazy" className="aspect-video w-24 shrink-0 rounded-xl object-cover" />
              ) : (
                <span aria-hidden className="aspect-video w-24 shrink-0 rounded-xl bg-primary-soft" />
              )}
              <span className="min-w-0">
                <span className="line-clamp-2 font-medium leading-snug">{p.title}</span>
                <time dateTime={p.publishedAt} className="text-xs text-muted">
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
