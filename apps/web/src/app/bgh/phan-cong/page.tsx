import type { Metadata } from "next";
import { TeachingManager } from "@/features/teaching";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Phân công giảng dạy" };

export default function TeachingPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Phân công giảng dạy" />
      <TeachingManager />
    </div>
  );
}
