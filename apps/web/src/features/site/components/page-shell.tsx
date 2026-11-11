import type { ReactNode } from "react";
import { Skeleton } from "@/shared/ui";

// Khung chung của các trang công khai: dải tiêu đề trên nền giấy ô li nhạt (điểm nhấn của trang công khai) + nội dung.
// Không tự vẽ <main>/header trang (đã có ở layout). Dải nằm trong khung nội dung (không tràn ra mép màn hình).
export function PageShell({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div className="space-y-8">
      <header className="relative overflow-hidden rounded-2xl border border-border bg-surface px-5 py-8 sm:px-8 sm:py-10">
        <div aria-hidden className="paper-grid absolute inset-0" />
        <div className="relative max-w-3xl space-y-3">
          <h1 className="text-3xl font-bold tracking-tight text-navy sm:text-4xl">{title}</h1>
          {description && <p className="text-lg text-muted">{description}</p>}
        </div>
      </header>
      {children}
    </div>
  );
}

export function Loading({ text = "Đang tải…" }: { text?: string }) {
  return <Skeleton label={text} />;
}
