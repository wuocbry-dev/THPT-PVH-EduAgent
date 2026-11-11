import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonStyles } from "@/shared/ui";

interface Props {
  basePath: string;
  page: number;
  totalPages: number;
  // Các tham số lọc giữ nguyên khi chuyển trang (category, q...).
  params: Record<string, string | undefined>;
}

function href(basePath: string, params: Props["params"], page: number) {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) if (value) search.set(key, value);
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `${basePath}?${query}` : basePath;
}

// Phân trang bằng liên kết thường (không cần JavaScript), giữ nguyên bộ lọc.
export function Pagination({ basePath, page, totalPages, params }: Props) {
  if (totalPages <= 1) return null;
  const linkClass = buttonStyles({ variant: "secondary", size: "sm" });
  return (
    <nav aria-label="Phân trang" className="flex items-center justify-center gap-3">
      {page > 1 ? (
        <Link href={href(basePath, params, page - 1)} className={linkClass} rel="prev">
          <ChevronLeft className="size-4" aria-hidden />
          Trang trước
        </Link>
      ) : (
        <span aria-disabled="true" className={linkClass}>
          <ChevronLeft className="size-4" aria-hidden />
          Trang trước
        </span>
      )}
      <span className="text-sm text-muted tabular-nums">
        Trang {page}/{totalPages}
      </span>
      {page < totalPages ? (
        <Link href={href(basePath, params, page + 1)} className={linkClass} rel="next">
          Trang sau
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      ) : (
        <span aria-disabled="true" className={linkClass}>
          Trang sau
          <ChevronRight className="size-4" aria-hidden />
        </span>
      )}
    </nav>
  );
}
