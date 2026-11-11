import type { Metadata } from "next";
import { Suspense } from "react";
import { MonitoringCenter } from "@/features/monitoring";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Bảo mật và đăng nhập" };

export default function MonitoringPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Bảo mật và đăng nhập" description="Đăng nhập sai, IP và tài khoản đang bị chặn tạm, phiên đăng nhập (thu hồi, buộc đăng xuất, khoá hàng loạt)." />
      {/* Đọc tham số URL (?tab=, ?user=) nên phải nằm trong Suspense. */}
      <Suspense fallback={<Skeleton />}>
        <MonitoringCenter section="security" />
      </Suspense>
    </div>
  );
}
