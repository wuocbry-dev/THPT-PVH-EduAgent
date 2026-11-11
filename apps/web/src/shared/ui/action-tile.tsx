import { ChevronRight, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "./cn";

export type ActionTileTone = "attention" | "neutral" | "done";

const TONES: Record<ActionTileTone, string> = {
  attention: "border-warning/40 bg-warning-soft/60",
  neutral: "border-border bg-surface",
  done: "border-border bg-surface",
};

// Ô "việc cần làm ngay" trên trang tổng quan của cổng: con số lớn + nhãn, cả ô là liên kết tới đúng trang xử lý.
// tone="attention" khi có việc đang chờ (viền/nền vàng nhạt + chữ "Cần xử lý" cho người không phân biệt được màu).
export function ActionTile({
  href,
  label,
  value,
  hint,
  icon: Icon,
  tone = "neutral",
  className,
}: {
  href: string;
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon?: LucideIcon;
  tone?: ActionTileTone;
  className?: string;
}) {
  return (
    <Link
      href={href}
      className={cn(
        "group flex min-h-28 flex-col justify-between gap-3 rounded-2xl border p-4 shadow-(--shadow-card) transition-[border-color,transform,box-shadow] duration-150",
        "hover:-translate-y-0.5 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
        TONES[tone],
        className,
      )}
    >
      <span className="flex items-start justify-between gap-2 text-sm font-medium text-foreground">
        <span className="flex items-center gap-2">
          {Icon && <Icon className="size-4 shrink-0 text-primary" aria-hidden />}
          {label}
        </span>
        <ChevronRight className="size-4 shrink-0 text-muted transition-transform duration-150 group-hover:translate-x-0.5" aria-hidden />
      </span>
      <span className="flex items-end justify-between gap-2">
        <span className="text-3xl font-bold text-navy tabular-nums">{value}</span>
        {tone === "attention" ? (
          <span className="text-xs font-semibold text-warning">Cần xử lý</span>
        ) : (
          hint && <span className="text-right text-xs text-muted">{hint}</span>
        )}
      </span>
      {tone === "attention" && hint && <span className="-mt-1 text-xs text-muted">{hint}</span>}
    </Link>
  );
}
