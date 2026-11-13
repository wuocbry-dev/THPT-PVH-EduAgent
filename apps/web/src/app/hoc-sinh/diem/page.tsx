import type { Metadata } from "next";
import { StudentScores } from "@/features/scores";
import { StudentTermResults } from "@/features/term-results";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Điểm của em" };

export default function StudentScoresPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Điểm của em" description="Em chỉ thấy điểm của chính mình, sau khi thầy cô công bố. Rê chuột (hoặc nhấn giữ) vào một cột điểm để xem mã đợt kiểm tra và ngày kiểm tra." />
      <StudentScores />
      <StudentTermResults />
    </div>
  );
}
