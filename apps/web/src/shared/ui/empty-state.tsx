import { Inbox, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

// Danh sách rỗng là lời mời làm bước tiếp theo: tiêu đề ngắn (tuỳ chọn), câu hướng dẫn (giữ nguyên chữ nghiệp vụ),
// và nút hành động nếu người dùng có quyền làm.
export function EmptyState({
  title,
  children,
  icon: Icon = Inbox,
  action,
  className,
}: {
  title?: ReactNode;
  children?: ReactNode;
  icon?: LucideIcon;
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center gap-3 rounded-2xl border border-dashed border-border-strong px-4 py-10 text-center", className)}>
      <span className="grid size-12 place-items-center rounded-full bg-primary-soft text-primary">
        <Icon className="size-6" aria-hidden />
      </span>
      {title && <p className="font-semibold text-foreground">{title}</p>}
      {children && <div className="max-w-prose text-sm text-muted">{children}</div>}
      {action && <div className="mt-1 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}
