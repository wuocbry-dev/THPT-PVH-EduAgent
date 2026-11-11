import type { Metadata } from "next";
import { TeacherGradebook } from "@/features/scores";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Sổ điểm" };

export default function TeacherGradebookPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Sổ điểm"
        description="Điểm và điểm trung bình các lớp–môn bạn dạy, đề nghị điều chỉnh điểm đã khoá. Bảng điểm lớp chủ nhiệm nằm ở trang Lớp chủ nhiệm."
      />
      <TeacherGradebook />
    </div>
  );
}
