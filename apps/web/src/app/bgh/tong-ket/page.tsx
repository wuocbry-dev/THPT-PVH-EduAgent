import type { Metadata } from "next";
import { PrincipalTermSummary } from "@/features/term-results";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Tổng kết và xếp loại" };

export default function TermSummaryPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Tổng kết và xếp loại"
        description="Xếp loại học tập, rèn luyện, kết quả cuối năm và danh hiệu theo khối, toàn trường; chốt khi đã khoá sổ và công bố cho học sinh."
      />
      <PrincipalTermSummary />
    </div>
  );
}
