import type { Metadata } from "next";
import { HomeroomClass, HomeroomTabs } from "@/features/academic";
import { HomeroomScoreBoard } from "@/features/scores";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Lớp chủ nhiệm" };

// Mọi việc của giáo viên chủ nhiệm ở một chỗ: danh sách lớp, mã kích hoạt, bảng điểm đã công bố.
export default function HomeroomPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Lớp chủ nhiệm"
        description="Danh sách học sinh, cấp lại mã kích hoạt và bảng điểm (đã công bố) của lớp bạn chủ nhiệm."
        className="print:hidden"
      />
      <HomeroomTabs roster={<HomeroomClass />} scores={<HomeroomScoreBoard />} />
    </div>
  );
}
