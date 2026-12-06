import type { Metadata } from "next";
import { HomeroomReportCards } from "@/features/report-cards";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Phiếu liên lạc" };

export default function HomeroomReportCardsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Phiếu liên lạc"
        description="Nhập số buổi nghỉ, rèn luyện tạm, nhận xét nề nếp; xem, gửi và in phiếu cho lớp chủ nhiệm; theo dõi cha mẹ đã xem."
      />
      <HomeroomReportCards />
    </div>
  );
}
