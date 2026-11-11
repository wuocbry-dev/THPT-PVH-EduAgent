import type { Metadata } from "next";
import { MyClasses } from "@/features/teaching";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Phân công của tôi" };

export default function MyClassesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Phân công của tôi" description="Các lớp–môn bạn được phân công dạy trong năm học, số tiết mỗi tuần và sĩ số." />
      <MyClasses />
    </div>
  );
}
