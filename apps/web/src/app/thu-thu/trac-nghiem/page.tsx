import type { Metadata } from "next";
import { QuizManager } from "@/features/quizzes";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Trắc nghiệm ôn tập" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Trắc nghiệm ôn tập" />
      <QuizManager />
    </div>
  );
}
