import type { Metadata } from "next";
import { AcademicManager } from "@/features/academic";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Học vụ" };

export default function AcademicPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Học vụ" />
      <AcademicManager />
    </div>
  );
}
