import type { Metadata } from "next";
import { MonitoringDashboard } from "@/features/monitoring";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Tổng quan hệ thống" };

// Bước 26: trung tâm điều khiển của quản trị hệ thống (dịch vụ, lỗi, hàng đợi, dung lượng kho, bảo mật).
export default function AdminHomePage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Tổng quan hệ thống" />
      <MonitoringDashboard />
    </div>
  );
}
