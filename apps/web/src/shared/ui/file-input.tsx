"use client";

import { Upload } from "lucide-react";
import { useEffect, useRef, useState, type InputHTMLAttributes, type ReactNode } from "react";
import { buttonStyles } from "./button";
import { cn } from "./cn";

// Ô chọn tệp tiếng Việt hoàn toàn: nút gốc của trình duyệt ("Choose File / No file chosen" theo ngôn ngữ máy) được ẩn,
// thay bằng nút "Chọn tệp" + tên tệp đã chọn. Ô input thật vẫn nhận focus bằng bàn phím (vòng focus trên khung) và cả khung
// là <label> nên bấm chỗ nào cũng mở hộp chọn tệp. Không đặt component này trong một <label> khác.
export function FileInput({
  label,
  hint,
  buttonLabel = "Chọn tệp",
  className,
  onChange,
  ...props
}: Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { label: ReactNode; hint?: ReactNode; buttonLabel?: string }) {
  const [names, setNames] = useState("");
  const input = useRef<HTMLInputElement>(null);

  // Form đặt lại (form.reset()) thì xoá tên tệp đang hiện.
  useEffect(() => {
    const form = input.current?.form;
    if (!form) return;
    const onReset = () => setNames("");
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);

  return (
    <div className={cn("space-y-1.5", className)}>
      <label className="block space-y-1.5">
        <span className="block text-sm font-medium text-foreground">{label}</span>
        <span
          className={cn(
            "flex min-h-14 cursor-pointer flex-wrap items-center gap-3 rounded-xl border border-dashed border-field-border bg-surface px-3 py-2.5 transition-colors duration-150 hover:border-primary",
            "focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/35 has-disabled:cursor-not-allowed has-disabled:opacity-60",
          )}
        >
          <input
            ref={input}
            type="file"
            className="sr-only"
            onChange={(e) => {
              setNames([...(e.currentTarget.files ?? [])].map((f) => f.name).join(", "));
              onChange?.(e);
            }}
            {...props}
          />
          <span aria-hidden className={buttonStyles({ variant: "secondary", size: "sm", className: "pointer-events-none" })}>
            <Upload className="size-4" />
            {buttonLabel}
          </span>
          <span className={cn("min-w-0 flex-1 truncate text-sm", names ? "text-foreground" : "text-muted")}>{names || "Chưa chọn tệp"}</span>
        </span>
      </label>
      {hint && <p className="text-sm text-muted">{hint}</p>}
    </div>
  );
}
