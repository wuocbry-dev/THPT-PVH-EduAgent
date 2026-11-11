import { Search } from "lucide-react";
import Link from "next/link";
import { flattenCategories, indent } from "@/features/categories";
import { getPublicCategories, getPublicPosts, searchPublicPosts } from "../api/public-posts";
import { NewsCard } from "./news-card";
import { Pagination } from "./pagination";
import { Alert, Button, chipStyles, EmptyState, Input } from "@/shared/ui";

const PAGE_SIZE = 9;

interface Props {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
  basePath: string;
  // Cố định chuyên mục (trang Thông báo): không hiện bộ lọc chuyên mục.
  fixedCategory?: string;
  emptyText?: string;
}

const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

// Danh sách bài có lọc theo chuyên mục, tìm kiếm và phân trang. Đọc searchParams nên phải đặt trong <Suspense>.
export async function NewsBrowser({ searchParams, basePath, fixedCategory, emptyText = "Chưa có bài viết nào." }: Props) {
  const raw = await searchParams;
  const page = Math.max(1, Math.min(10_000, Number.parseInt(first(raw.page) ?? "1", 10) || 1));
  const q = first(raw.q)?.trim().slice(0, 100) || undefined;
  const requested = first(raw.category);
  const category = fixedCategory ?? (requested && /^[a-z0-9-]{1,120}$/.test(requested) ? requested : undefined);

  const [categories, result] = await Promise.all([
    fixedCategory ? Promise.resolve([]) : getPublicCategories(),
    q ? searchPublicPosts({ category, q, page, pageSize: PAGE_SIZE }) : getPublicPosts({ category, page, pageSize: PAGE_SIZE }),
  ]);
  const totalPages = result ? Math.max(1, Math.ceil(result.total / result.pageSize)) : 1;
  const params = { category: fixedCategory ? undefined : category, q };
  const tabClass = (active: boolean) => chipStyles(active);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        {!fixedCategory && (
          <nav aria-label="Chuyên mục" className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] sm:flex-wrap sm:overflow-visible">
            <Link href={q ? `${basePath}?q=${encodeURIComponent(q)}` : basePath} aria-current={!category ? "page" : undefined} className={tabClass(!category)}>
              Tất cả
            </Link>
            {flattenCategories(categories).map(({ category: c, depth }) => (
              <Link
                key={c.id}
                href={`${basePath}?category=${c.slug}${q ? `&q=${encodeURIComponent(q)}` : ""}`}
                aria-current={category === c.slug ? "page" : undefined}
                className={tabClass(category === c.slug)}
              >
                {indent(depth)}
                {c.name}
              </Link>
            ))}
          </nav>
        )}
        {/* Form GET: tìm kiếm không cần JavaScript. */}
        <form action={basePath} method="get" role="search" className="flex w-full gap-2 sm:w-auto">
          {category && !fixedCategory && <input type="hidden" name="category" value={category} />}
          <Input
            type="search"
            name="q"
            defaultValue={q}
            maxLength={100}
            placeholder="Tìm theo tiêu đề, nội dung"
            aria-label="Tìm kiếm bài viết"
            className="min-w-0 flex-1 sm:w-72 sm:flex-none"
          />
          <Button type="submit" className="h-11">
            <Search className="size-4" aria-hidden />
            Tìm
          </Button>
        </form>
      </div>

      {q && result && (
        <p className="text-sm text-muted">
          {result.total} kết quả cho “{q}”
        </p>
      )}

      {result === null ? (
        <Alert tone="warning" title="Không tải được danh sách bài viết">
          Máy chủ đang bận hoặc mất kết nối. Hãy tải lại trang sau ít phút.
        </Alert>
      ) : result.items.length === 0 ? (
        <EmptyState
          icon={q ? Search : undefined}
          title={q ? "Không tìm thấy bài viết phù hợp" : emptyText}
          action={
            q ? (
              <Link href={category && !fixedCategory ? `${basePath}?category=${category}` : basePath} className="text-sm font-medium text-primary underline">
                Xoá từ khoá và xem tất cả
              </Link>
            ) : undefined
          }
        >
          {q ? "Thử từ khoá ngắn hơn hoặc bỏ dấu." : undefined}
        </EmptyState>
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {result.items.map((post) => (
            <li key={post.id} className="contents">
              <NewsCard post={post} />
            </li>
          ))}
        </ul>
      )}

      <Pagination basePath={basePath} page={page} totalPages={totalPages} params={params} />
    </div>
  );
}
