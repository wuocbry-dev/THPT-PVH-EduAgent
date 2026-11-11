import { CircleAlert, CircleCheck, Info, TriangleAlert, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { cn } from "./cn";

export type AlertTone = "danger" | "warning" | "success" | "info";

const TONES: Record<AlertTone, { className: string; Icon: LucideIcon }> = {
  danger: { className: "border-danger/35 bg-danger-soft text-danger", Icon: CircleAlert },
  warning: { className: "border-warning/35 bg-warning-soft text-warning", Icon: TriangleAlert },
  success: { className: "border-success/35 bg-success-soft text-success", Icon: CircleCheck },
  info: { className: "border-primary-soft-border bg-primary-soft text-primary", Icon: Info },
};

// Khung thông báo tại chỗ (lỗi form, cảnh báo, kết quả). Lỗi dùng role="alert" để trình đọc màn hình đọc ngay.
// `title`: dòng đậm nói điều đã xảy ra; `action`: nút sửa/thử lại đặt ngay trong khung.
export function Alert({
  tone = "info",
  title,
  children,
  action,
  className,
}: {
  tone?: AlertTone;
  title?: ReactNode;
  children?: ReactNode;
  action?: ReactNode;
  className?: string;
}) {
  const { className: toneClass, Icon } = TONES[tone];
  return (
    <div role={tone === "danger" ? "alert" : "status"} className={cn("flex items-start gap-3 rounded-xl border px-4 py-3 text-sm", toneClass, className)}>
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden />
      <div className="min-w-0 flex-1 space-y-1 break-words">
        {title && <p className="font-semibold">{title}</p>}
        {children && <div className={title ? "text-foreground" : undefined}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}
