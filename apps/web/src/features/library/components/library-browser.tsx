import { LIBRARY_KIND_NAMES, LIBRARY_KINDS, parseGradeLevel, PUBLIC_GRADE_LEVELS, type LibraryKind } from "@pvh/shared";
import { ChevronLeft, ChevronRight, Search } from "lucide-react";
import Link from "next/link";
import { Alert, Button, buttonStyles, chipStyles, EmptyState, Input, Section } from "@/shared/ui";
import { getLibraryHome, getLibraryList, PAGE_SIZE, type LibraryQuery } from "../api/public-library";
import { CardGrid } from "./library-card";

const BASE = "/thu-vien";
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

// Tham số trên địa chỉ trang: khối là ?khoi= (gradeLevel chỉ là tên gửi API).
function href(params: LibraryQuery) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value && !(key === "page" && value === 1)) search.set(key === "gradeLevel" ? "khoi" : key, String(value));
  }
  const query = search.toString();
  return query ? `${BASE}?${query}` : BASE;
}

const chip = (active: boolean) => chipStyles(active);

// Trang chủ thư viện số: tìm kiếm (không dấu), danh mục, loại, mới thêm, đọc nhiều, danh sách có phân trang.
// Khách thấy tài liệu toàn trường (có cache); người đăng nhập thấy thêm tài liệu dành cho khối/lớp mình hoặc cho nhân sự.
// Đọc searchParams và cookie nên phải đặt trong <Suspense>.
export async function LibraryBrowser({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const raw = await searchParams;
  const q = first(raw.q)?.trim().slice(0, 100) || undefined;
  const categoryParam = first(raw.category);
  const category = categoryParam && /^[a-z0-9-]{1,120}$/.test(categoryParam) ? categoryParam : undefined;
  const kindParam = first(raw.kind);
  const kind = (LIBRARY_KINDS as readonly string[]).includes(kindParam ?? "") ? (kindParam as LibraryKind) : undefined;
  const sort = first(raw.sort) === "popular" ? "popular" : undefined;
  // ?khoi=10|11|12 (bước 57); giá trị khác thì bỏ qua.
  const gradeLevel = parseGradeLevel(raw.khoi) ?? undefined;
  const page = Math.max(1, Math.min(500, Number.parseInt(first(raw.page) ?? "1", 10) || 1));
  const filtered = !!(q || category || kind || sort || gradeLevel || page > 1);
  const query: LibraryQuery = { q, category, kind, sort, gradeLevel, page };

  const [home, list] = await Promise.all([getLibraryHome(), getLibraryList(query)]);
  const totalPages = list ? Math.max(1, Math.ceil(list.total / PAGE_SIZE)) : 1;

  return (
    <div className="space-y-8">
      <form action={BASE} method="get" role="search" className="flex gap-2">
        {category && <input type="hidden" name="category" value={category} />}
        {kind && <input type="hidden" name="kind" value={kind} />}
        {gradeLevel && <input type="hidden" name="khoi" value={gradeLevel} />}
        <Input
          type="search"
          name="q"
          defaultValue={q}
          maxLength={100}
          placeholder="Tìm sách, tác giả, chủ đề… (gõ không dấu cũng được)"
          aria-label="Tìm trong thư viện"
          className="min-w-0 flex-1"
        />
        <Button type="submit" className="h-11">
          <Search className="size-4" aria-hidden />
          Tìm
        </Button>
      </form>

      <nav aria-label="Danh mục thư viện" className="space-y-3">
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:thin] sm:flex-wrap sm:overflow-visible">
          <Link href={href({ q, kind, gradeLevel })} aria-current={!category ? "page" : undefined} className={chip(!category)}>
            Tất cả danh mục
          </Link>
          {home?.categories
            .filter((c) => !c.parentId)
            .map((c) => (
              <Link
                key={c.id}
                href={href({ q, kind, gradeLevel, category: c.slug })}
                aria-current={category === c.slug ? "page" : undefined}
                className={chip(category === c.slug)}
              >
                {c.name}
                {c.itemCount > 0 && <span className="tabular-nums opacity-80">({c.itemCount})</span>}
              </Link>
            ))}
        </div>
        <div className="flex flex-wrap gap-2">
          {LIBRARY_KINDS.map((k) => (
            <Link key={k} href={href({ q, category, gradeLevel, kind: kind === k ? undefined : k })} aria-current={kind === k ? "page" : undefined} className={chip(kind === k)}>
              {LIBRARY_KIND_NAMES[k]}
            </Link>
          ))}
          <span aria-hidden className="mx-1 hidden w-px self-stretch bg-border sm:block" />
          {PUBLIC_GRADE_LEVELS.map((level) => (
            <Link
              key={level}
              href={href({ q, category, kind, sort, gradeLevel: gradeLevel === level ? undefined : level })}
              aria-current={gradeLevel === level ? "page" : undefined}
              className={chip(gradeLevel === level)}
            >
              Khối {level}
            </Link>
          ))}
        </div>
      </nav>

      {!filtered && home && (
        <>
          {home.newest.length > 0 && (
            <Section title="Mới thêm">
              <CardGrid items={home.newest} />
            </Section>
          )}
          {home.mostRead.length > 0 && (
            <Section
              title="Đọc nhiều"
              actions={
                <Link href={href({ sort: "popular" })} className="text-sm font-medium text-primary hover:underline">
                  Xem tất cả
                </Link>
              }
            >
              <CardGrid items={home.mostRead} />
            </Section>
          )}
        </>
      )}

      <Section title={q ? `Kết quả cho “${q}”` : sort === "popular" ? "Đọc nhiều nhất" : "Tất cả tài liệu"} description={list && list.items.length > 0 ? `${list.total} tài liệu` : undefined}>
        {list === null ? (
          <Alert tone="warning" title="Không tải được thư viện">
            Máy chủ đang bận hoặc mất kết nối. Hãy tải lại trang sau ít phút.
          </Alert>
        ) : list.items.length === 0 ? (
          <EmptyState
            title={filtered ? "Không tìm thấy tài liệu phù hợp" : "Thư viện chưa có tài liệu nào"}
            action={
              filtered ? (
                <Link href={BASE} className="text-sm font-medium text-primary underline">
                  Bỏ lọc và xem tất cả
                </Link>
              ) : undefined
            }
          >
            {filtered ? "Thử từ khoá khác hoặc chọn danh mục khác." : undefined}
          </EmptyState>
        ) : (
          <CardGrid items={list.items} />
        )}
        {totalPages > 1 && (
          <nav aria-label="Phân trang" className="flex items-center justify-center gap-3">
            {page > 1 && (
              <Link href={href({ ...query, page: page - 1 })} rel="prev" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                <ChevronLeft className="size-4" aria-hidden />
                Trang trước
              </Link>
            )}
            <span className="text-sm text-muted tabular-nums">
              Trang {page}/{totalPages}
            </span>
            {page < totalPages && (
              <Link href={href({ ...query, page: page + 1 })} rel="next" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                Trang sau
                <ChevronRight className="size-4" aria-hidden />
              </Link>
            )}
          </nav>
        )}
      </Section>

      <p className="text-sm text-muted">
        Đọc, nghe, xem tài liệu cần đăng nhập bằng tài khoản của trường. Xem thêm{" "}
        <Link href="/thu-vien/anh" className="font-medium text-primary underline">
          thư viện ảnh hoạt động
        </Link>
        .
      </p>
    </div>
  );
}
