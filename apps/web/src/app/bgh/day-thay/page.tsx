import type { Metadata } from "next";
import { SubstitutionsPage } from "@/features/timetable";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Dạy thay" };

export default function SubstitutionsRoute() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Dạy thay"
        description="Ghi giáo viên nghỉ, sắp người dạy thay theo ngày (thời khoá biểu tuần không đổi) và thống kê số tiết dạy thay để tính công."
      />
      <SubstitutionsPage />
    </div>
  );
}
