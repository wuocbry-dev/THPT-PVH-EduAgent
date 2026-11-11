import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";
import { cn, hasUtility } from "./cn";

// Ô nhập, ô chọn, vùng soạn chữ: bo rounded-xl, viền field-border (đạt 3:1 với nền), vòng focus màu accent.
// Chữ 16px để Safari trên iPhone không tự phóng to khi chạm vào ô. Ô lỗi: aria-invalid="true" thì viền đỏ.
// Kích thước: mặc định rộng hết khung và cao 44px; người gọi truyền lớp w-…/h-… thì dùng lớp đó thay mặc định.
// `dense`: ô nhỏ trong bảng/lưới (cao 36px, chữ 14px).
const fieldBase = cn(
  "rounded-xl border border-field-border bg-surface px-3 text-foreground placeholder:text-muted",
  "transition-[border-color,box-shadow] duration-150 hover:border-primary",
  "focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/35 focus-visible:outline-none",
  "disabled:cursor-not-allowed disabled:bg-surface-muted disabled:opacity-70 aria-[invalid=true]:border-danger",
);

// Lớp đầy đủ cho phần tử gốc khi bắt buộc phải dùng thẻ HTML thường (vd. ô trong thư viện bên thứ ba); code mới dùng Input/Select/Textarea.
export const fieldClass = cn(fieldBase, "w-full py-2 text-base");

function sized(className: string | undefined, dense: boolean, height: string | null): string {
  return cn(
    fieldBase,
    !hasUtility(className, "w-", "flex-1", "grow") && "w-full",
    dense ? "text-sm" : "text-base",
    height && !hasUtility(className, "h-", "min-h-") && (dense ? "h-9" : height),
    className,
  );
}

type Dense = { dense?: boolean };

export function Input({ className, dense = false, ...props }: InputHTMLAttributes<HTMLInputElement> & Dense) {
  return <input className={sized(className, dense, "h-11")} {...props} />;
}

export function Select({ className, dense = false, ...props }: SelectHTMLAttributes<HTMLSelectElement> & Dense) {
  return <select className={sized(className, dense, props.multiple ? null : "h-11")} {...props} />;
}

export function Textarea({ className, dense = false, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement> & Dense) {
  return <textarea className={cn(sized(className, dense, null), "py-2 leading-relaxed", !hasUtility(className, "min-h-", "h-") && "min-h-24")} {...props} />;
}

// Ô đánh dấu có nhãn bấm được cả dòng (vùng chạm ≥ 40px). `description`: dòng giải thích nhỏ dưới nhãn.
export function Checkbox({
  label,
  description,
  className,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode; description?: ReactNode }) {
  return (
    <label className={cn("flex min-h-10 items-start gap-3 py-2 text-sm has-disabled:cursor-not-allowed has-disabled:opacity-60", className)}>
      <input type="checkbox" className="mt-0.5 size-4 shrink-0" {...props} />
      <span className="min-w-0">
        <span className="text-foreground">{label}</span>
        {description && <span className="mt-0.5 block text-muted">{description}</span>}
      </span>
    </label>
  );
}

// Thông báo lỗi của từng ô/form: giữ tại chỗ (không dùng Toast).
export const errorClass = "text-sm text-danger";
