import type { ReactNode } from "react";
import { cn } from "./cn";

// Một nhóm nội dung trong trang: tiêu đề h2 (+ mô tả, + nút thao tác bên phải), ngăn với nhóm trước bằng đường kẻ.
// Không có khung viền: các cổng bớt "chia mọi thứ thành thẻ", bảng/biểu mẫu bên trong tự có khung của mình nếu cần.
export function Section({
  title,
  description,
  actions,
  children,
  className,
  headingLevel = 2,
  id,
}: {
  title: ReactNode;
  description?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  className?: string;
  headingLevel?: 2 | 3;
  // id của tiêu đề (để liên kết neo hoặc aria-labelledby); không bắt buộc.
  id?: string;
}) {
  const Heading = headingLevel === 2 ? "h2" : "h3";
  return (
    <section aria-labelledby={id} className={cn("space-y-4 border-t border-border pt-6 first:border-t-0 first:pt-0", className)}>
      <div className="flex flex-wrap items-end justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 space-y-1">
          <Heading id={id} className={cn("font-semibold text-navy", headingLevel === 2 ? "text-lg" : "text-base")}>
            {title}
          </Heading>
          {description && <p className="max-w-prose text-sm text-muted">{description}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>
      {children}
    </section>
  );
}
