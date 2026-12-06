import type { Metadata } from "next";
import { StudentReportCards } from "@/features/report-cards";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Phiếu liên lạc" };

export default function StudentReportCardsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Phiếu liên lạc" description="Cha mẹ xem phiếu bằng tài khoản của em, in hoặc lưu PDF, và bấm xác nhận đã xem." />
      <StudentReportCards />
    </div>
  );
}
