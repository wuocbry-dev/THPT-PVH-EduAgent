import type { Metadata } from "next";
import { Suspense } from "react";
import { AssistantScreen } from "@/features/assistant";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Hỏi bài" };

export default function StudyPage() {
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Hỏi bài" description="Hỏi Trợ lý học tập về bài học; câu trả lời lấy từ tài liệu Thư viện số của trường và luôn ghi nguồn. Câu hỏi không được lưu lại." />
      <Suspense fallback={<Skeleton lines={6} />}>
        <AssistantScreen mode="study" />
      </Suspense>
    </div>
  );
}
