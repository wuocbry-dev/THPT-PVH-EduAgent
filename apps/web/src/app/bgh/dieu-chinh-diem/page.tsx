import type { Metadata } from "next";
import { AdjustmentReview } from "@/features/scores";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Duyệt điều chỉnh điểm" };

export default function AdjustmentReviewPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Duyệt đề nghị điều chỉnh điểm" description="Giáo viên gửi đề nghị khi muốn sửa điểm đã quá hạn nhập hoặc đã khoá sổ. Mọi lần duyệt đều được lưu vào lịch sử điểm." />
      <AdjustmentReview />
    </div>
  );
}
