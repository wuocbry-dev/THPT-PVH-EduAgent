import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes } from "react";
import { cn, hasUtility } from "./cn";

export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-primary text-primary-foreground shadow-(--shadow-card) hover:bg-primary-hover",
  secondary: "border border-border-strong bg-surface text-foreground hover:border-primary-soft-border hover:bg-primary-soft",
  ghost: "text-primary hover:bg-primary-soft",
  danger: "bg-danger text-danger-foreground shadow-(--shadow-card) hover:bg-danger/90",
};

// Chiều cao cố định theo cỡ (người gọi tự đặt h-…/px-… thì bỏ giá trị mặc định, vì cn() không gộp lớp trùng); trên màn hình cảm ứng nút nhỏ được nới tối thiểu 40px để dễ chạm.
const HEIGHTS: Record<ButtonSize, string> = {
  sm: "h-8 pointer-coarse:h-10",
  md: "h-10",
  lg: "h-12",
};
const PADDINGS: Record<ButtonSize, string> = {
  sm: "gap-1.5 text-sm",
  md: "gap-2 text-sm",
  lg: "gap-2 text-base",
};
const PAD_X: Record<ButtonSize, string> = { sm: "px-3", md: "px-4", lg: "px-5" };
const ICON_ONLY: Record<ButtonSize, string> = {
  sm: "size-8 pointer-coarse:size-10",
  md: "size-10",
  lg: "size-12",
};

// Lớp của nút, dùng cho cả <Link> trông như nút. Nút bo rounded-xl; bấm thì nhích xuống 1px (phản hồi tức thì).
// iconOnly: nút vuông chỉ có icon, BẮT BUỘC có aria-label tiếng Việt.
export function buttonStyles({
  variant = "primary",
  size = "md",
  full = false,
  iconOnly = false,
  className,
}: { variant?: ButtonVariant; size?: ButtonSize; full?: boolean; iconOnly?: boolean; className?: string } = {}): string {
  return cn(
    "inline-flex shrink-0 items-center justify-center rounded-xl font-medium whitespace-nowrap select-none",
    "transition-[background-color,border-color,color,transform] duration-150 active:translate-y-px",
    "focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-background focus-visible:outline-none",
    "disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
    VARIANTS[variant],
    iconOnly
      ? cn(ICON_ONLY[size], "p-0")
      : cn(!hasUtility(className, "h-") && HEIGHTS[size], PADDINGS[size], !hasUtility(className, "px-", "p-") && PAD_X[size]),
    full && "w-full",
    className,
  );
}

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  full?: boolean;
  iconOnly?: boolean;
  // Đang xử lý: khoá nút, hiện vòng quay; chữ giữ nguyên để người dùng biết đang làm gì.
  loading?: boolean;
}

export function Button({ variant, size, full, iconOnly, loading = false, className, children, disabled, type = "button", ...props }: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={buttonStyles({ variant, size, full, iconOnly, className })}
      {...props}
    >
      {loading && <LoaderCircle className="size-4 animate-spin" aria-hidden />}
      {iconOnly && loading ? null : children}
    </button>
  );
}
