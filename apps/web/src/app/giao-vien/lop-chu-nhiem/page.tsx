import type { Metadata } from "next";
import { HomeroomClass, HomeroomTabs } from "@/features/academic";
import { HomeroomScoreBoard } from "@/features/scores";
import { HomeroomConduct, HomeroomTermResults } from "@/features/term-results";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Lớp chủ nhiệm" };

// Mọi việc của giáo viên chủ nhiệm ở một chỗ: danh sách lớp, mã kích hoạt, bảng điểm đã công bố, rèn luyện, tổng kết lớp.
export default function HomeroomPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Lớp chủ nhiệm"
        description="Danh sách học sinh, cấp lại mã kích hoạt, bảng điểm (đã công bố), đánh giá rèn luyện và tổng kết của lớp bạn chủ nhiệm."
        className="print:hidden"
      />
      <HomeroomTabs roster={<HomeroomClass />} scores={<HomeroomScoreBoard />} conduct={<HomeroomConduct />} results={<HomeroomTermResults />} />
    </div>
  );
}
