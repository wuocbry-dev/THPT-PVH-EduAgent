import type { Metadata } from "next";
import { RolloverWizard } from "@/features/rollover";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Kết thúc năm học" };

export default function RolloverPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Kết thúc năm học"
        description="Kiểm tra năm cũ, tạo năm học mới và lớp mới, xếp học sinh theo kết quả cuối năm, chép cấu hình dạy học, rồi chuyển năm trong một lần. Hoàn tác được trong 24 giờ khi năm mới chưa có dữ liệu mới."
      />
      <RolloverWizard />
    </div>
  );
}
