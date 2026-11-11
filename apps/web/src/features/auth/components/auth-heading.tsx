import type { ReactNode } from "react";

// Tiêu đề trong thẻ của khu xác thực ((auth)/layout.tsx đã vẽ thẻ): đúng một h1 mỗi trang.
export function AuthHeading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="space-y-2">
      <h1 className="text-2xl font-bold tracking-tight text-navy sm:text-[1.75rem]">{title}</h1>
      {children && <p className="text-muted">{children}</p>}
    </div>
  );
}
