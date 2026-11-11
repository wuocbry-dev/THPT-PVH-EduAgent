import { LIBRARY_KIND_NAMES, type LibraryCardDto } from "@pvh/shared";
import Link from "next/link";
import { mediaSrc } from "@/shared/lib/media-url";
import { CoverImage } from "@/shared/ui";

export const itemPath = (slug: string) => `/thu-vien/tai-lieu/${slug}`;

// Thẻ tài liệu: bìa (không có/lỗi thì ảnh thay thế ô li + loại tài liệu), tên, tác giả, mô tả ngắn. Không có link file (đọc phải vào trang tài liệu).
export function LibraryCard({ item, note }: { item: LibraryCardDto; note?: string }) {
  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl border border-border bg-surface shadow-(--shadow-card)">
      <Link href={itemPath(item.slug)} className="block" tabIndex={-1} aria-hidden>
        <CoverImage src={item.coverUrl ? mediaSrc(item.coverUrl) : null} label={LIBRARY_KIND_NAMES[item.kind]} className="aspect-[3/4] w-full" />
      </Link>
      <div className="flex flex-1 flex-col gap-1 p-3">
        <p className="text-xs text-muted">
          <span className="font-medium text-navy">{LIBRARY_KIND_NAMES[item.kind]}</span> · {item.categoryName}
        </p>
        <h3 className="line-clamp-2 font-semibold leading-snug">
          <Link href={itemPath(item.slug)} className="hover:underline">
            {item.title}
          </Link>
        </h3>
        {item.author && <p className="line-clamp-1 text-sm text-muted">{item.author}</p>}
        {item.description && <p className="line-clamp-2 text-sm text-muted">{item.description}</p>}
        <p className="mt-auto pt-1 text-xs text-muted">
          {item.audienceLabel !== "Toàn trường" && <span className="mr-2 rounded-xl bg-warning-soft px-1 text-warning">{item.audienceLabel}</span>}
          {note ?? `${item.viewCount} lượt đọc`}
        </p>
      </div>
    </article>
  );
}

export function CardGrid<T extends LibraryCardDto>({ items, note }: { items: T[]; note?: (item: T) => string | undefined }) {
  return (
    <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {items.map((item) => (
        <li key={item.id}>
          <LibraryCard item={item} note={note?.(item)} />
        </li>
      ))}
    </ul>
  );
}
