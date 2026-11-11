import { cn } from "./cn";

// Chip lọc (chuyên mục, loại tài liệu…) dạng liên kết hoặc nút: rounded-full, mục đang chọn tô primary.
// Đặt aria-current="page" (liên kết) hoặc aria-pressed (nút) cho mục đang chọn để không chỉ dựa vào màu.
export function chipStyles(active: boolean, className?: string): string {
  return cn(
    "inline-flex h-9 shrink-0 items-center gap-1 rounded-full border px-3.5 text-sm font-medium whitespace-nowrap transition-colors duration-150",
    "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
    active
      ? "border-primary bg-primary text-primary-foreground"
      : "border-border-strong bg-surface text-foreground hover:border-primary-soft-border hover:bg-primary-soft",
    className,
  );
}
