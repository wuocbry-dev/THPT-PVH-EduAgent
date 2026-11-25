import type { Metadata } from "next";
import { Suspense } from "react";
import { SettingsForm } from "@/features/settings";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Cấu hình hệ thống" };

export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Cấu hình hệ thống" />
      {/* Đọc mục đang mở từ URL (?muc=) nên phải nằm trong Suspense. */}
      <Suspense fallback={<Skeleton />}>
        <SettingsForm />
      </Suspense>
    </div>
  );
}
