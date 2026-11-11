import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Breadcrumbs, type Crumb } from "./breadcrumbs";
import { buttonStyles } from "./button";
import { cn } from "./cn";

// Đầu trang: đường dẫn vị trí, nút Quay lại (về đúng danh sách cũ, giữ query string), đúng MỘT h1, mô tả, nút thao tác chính.
// Mỗi trang gọi một lần. `back.href` nên là đường dẫn danh sách kèm bộ lọc đang xem (vd. "/bgh/bai-viet?trang-thai=cho-duyet").
export function PageHeader({
  title,
  description,
  crumbs,
  back,
  actions,
  meta,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  crumbs?: Crumb[];
  back?: { href: string; label?: string };
  actions?: ReactNode;
  // Dòng nhỏ dưới tiêu đề: trạng thái, người tạo, thời gian…
  meta?: ReactNode;
  className?: string;
}) {
  return (
    <header className={cn("space-y-3", className)}>
      {(crumbs?.length || back) && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {back && (
            <Link href={back.href} className={buttonStyles({ variant: "ghost", size: "sm", className: "-ml-2" })}>
              <ArrowLeft className="size-4" aria-hidden />
              {back.label ?? "Quay lại"}
            </Link>
          )}
          {crumbs && crumbs.length > 0 && <Breadcrumbs items={crumbs} />}
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <h1 className="text-2xl font-bold tracking-tight text-navy md:text-[1.75rem]">{title}</h1>
          {meta && <div className="flex flex-wrap items-center gap-2 text-sm text-muted">{meta}</div>}
          {description && <p className="max-w-prose text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
    </header>
  );
}
