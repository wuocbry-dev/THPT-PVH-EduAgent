import type { InputHTMLAttributes } from "react";
import { cn } from "./cn";

// Công tắc gạt bật/tắt (checkbox thật nên dùng được bằng bàn phím và trình đọc màn hình). Nhãn do người gọi gắn qua id/htmlFor
// hoặc aria-label. Kèm chữ Bật/Tắt để không chỉ phân biệt bằng màu.
export function Switch({ checked, className, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, "type" | "role"> & { checked: boolean }) {
  return (
    <span className={cn("inline-flex min-h-9 items-center gap-2.5", className)}>
      <span className="relative inline-block h-6 w-11 shrink-0">
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          className="peer absolute inset-0 z-10 m-0 size-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          {...props}
        />
        <span
          aria-hidden
          className={cn(
            "absolute inset-0 rounded-full border transition-colors duration-150 peer-focus-visible:ring-2 peer-focus-visible:ring-accent peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background peer-disabled:opacity-60",
            checked ? "border-primary bg-primary" : "border-field-border bg-surface-muted",
          )}
        />
        <span
          aria-hidden
          className={cn(
            "absolute top-1 left-1 size-4 rounded-full transition-transform duration-150",
            checked ? "translate-x-5 bg-primary-foreground" : "bg-field-border",
          )}
        />
      </span>
      <span aria-hidden className="w-7 text-sm text-muted">
        {checked ? "Bật" : "Tắt"}
      </span>
    </span>
  );
}
