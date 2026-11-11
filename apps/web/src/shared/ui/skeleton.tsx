import { cn } from "./cn";

// Trạng thái đang tải, kèm chữ ẩn cho trình đọc màn hình. Giữ chỗ gần đúng kích thước nội dung thật (không nhảy bố cục):
// - "lines": vài dòng chữ (mặc định);
// - "table": bảng `lines` hàng;
// - "tiles": hàng ô số liệu/việc cần làm (`lines` ô).
export function Skeleton({
  lines = 3,
  className,
  label = "Đang tải…",
  variant = "lines",
}: {
  lines?: number;
  className?: string;
  label?: string;
  variant?: "lines" | "table" | "tiles";
}) {
  const bar = "animate-pulse rounded-full bg-border";
  return (
    <div role="status" aria-live="polite" className={cn(variant === "tiles" ? "grid gap-3 sm:grid-cols-2 lg:grid-cols-4" : "space-y-2", className)}>
      <span className="sr-only">{label}</span>
      {variant === "lines" &&
        Array.from({ length: lines }, (_, i) => (
          <div key={i} aria-hidden className={cn("h-4", bar, i === lines - 1 && lines > 1 ? "w-2/3" : "w-full")} />
        ))}
      {variant === "table" && (
        <div aria-hidden className="overflow-hidden rounded-2xl border border-border bg-surface">
          <div className="h-10 border-b border-border-strong bg-surface-muted" />
          {Array.from({ length: lines }, (_, i) => (
            <div key={i} className="flex items-center gap-4 border-t border-border px-3 py-3 first:border-t-0">
              <div className={cn("h-3.5 w-1/4", bar)} />
              <div className={cn("h-3.5 flex-1", bar)} />
              <div className={cn("h-3.5 w-16", bar)} />
            </div>
          ))}
        </div>
      )}
      {variant === "tiles" &&
        Array.from({ length: lines }, (_, i) => (
          <div key={i} aria-hidden className="space-y-3 rounded-2xl border border-border bg-surface p-4">
            <div className={cn("h-3.5 w-1/2", bar)} />
            <div className={cn("h-7 w-12", bar)} />
          </div>
        ))}
    </div>
  );
}
