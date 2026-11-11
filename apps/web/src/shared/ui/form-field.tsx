"use client";

import { useId, type ReactNode } from "react";
import { cn } from "./cn";
import { errorClass } from "./field";

// Dùng trong Client Component (nhận hàm con).
export interface FieldControlProps {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
  required?: boolean;
}

// Một ô của form: nhãn luôn hiện (không dùng placeholder thay nhãn), gợi ý dưới nhãn, lỗi ngay dưới ô.
// Ô nhận id/aria-describedby/aria-invalid qua hàm con, vd.
//   <Field label="Họ và tên" error={errors.name} required>{(p) => <Input {...p} value={name} onChange={…} />}</Field>
export function Field({
  label,
  hint,
  error,
  required = false,
  id: idProp,
  className,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode;
  required?: boolean;
  id?: string;
  className?: string;
  children: (props: FieldControlProps) => ReactNode;
}) {
  const auto = useId();
  const id = idProp ?? auto;
  const hintId = hint ? `${id}-goi-y` : undefined;
  const errorId = error ? `${id}-loi` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={cn("space-y-1.5", className)}>
      <label htmlFor={id} className="block text-sm font-medium text-foreground">
        {label}
        {required && (
          <span className="text-danger" aria-hidden>
            {" "}
            *
          </span>
        )}
      </label>
      {hint && (
        <p id={hintId} className="text-sm text-muted">
          {hint}
        </p>
      )}
      {children({ id, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined, required: required || undefined })}
      {error && (
        <p id={errorId} className={errorClass}>
          {error}
        </p>
      )}
    </div>
  );
}
