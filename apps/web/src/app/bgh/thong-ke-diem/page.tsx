import type { Metadata } from "next";
import { PrincipalScoreStats } from "@/features/scores";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Xem và thống kê điểm" };

export default function PrincipalScoreStatsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Xem và thống kê điểm" />
      <PrincipalScoreStats />
    </div>
  );
}
