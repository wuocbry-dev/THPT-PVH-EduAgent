import type { Metadata } from "next";
import { StudyAssistant } from "@/features/study";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Hỏi bài" };

export default function StudyPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Hỏi bài" description="Hỏi Trợ lý học tập về bài học; câu trả lời lấy từ tài liệu Thư viện số của trường và luôn ghi nguồn." />
      <StudyAssistant />
    </div>
  );
}
