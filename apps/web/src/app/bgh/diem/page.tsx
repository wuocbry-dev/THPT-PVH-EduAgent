import type { Metadata } from "next";
import { PrincipalScores } from "@/features/scores";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Đợt thi và điểm" };

export default function PrincipalScoresPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Đợt thi và tiến độ nhập điểm" />
      <PrincipalScores />
    </div>
  );
}
