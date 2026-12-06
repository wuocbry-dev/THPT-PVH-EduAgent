import type { Metadata } from "next";
import { PrincipalReportCards } from "@/features/report-cards";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Phiếu liên lạc" };

export default function PrincipalReportCardsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Phiếu liên lạc"
        description="Tạo đợt báo điểm, theo dõi giáo viên chủ nhiệm gửi phiếu và cha mẹ xác nhận đã xem; xem và in phiếu của từng lớp."
      />
      <PrincipalReportCards />
    </div>
  );
}
