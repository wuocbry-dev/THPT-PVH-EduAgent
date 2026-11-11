import type { Metadata } from "next";
import { ScoreLocksManager } from "@/features/scores";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Hạn nhập và khoá sổ" };

export default function ScoreLocksPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Hạn nhập điểm, khoá sổ và công thức điểm" />
      <ScoreLocksManager />
    </div>
  );
}
