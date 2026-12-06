import type { Metadata } from "next";
import { Suspense } from "react";
import { AcademicManager } from "@/features/academic";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Học vụ" };

export default function AcademicPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Học vụ" />
      {/* Đọc `?chu-nhiem=thieu` (useSearchParams) nên đặt trong <Suspense>. */}
      <Suspense fallback={<Skeleton />}>
        <AcademicManager />
      </Suspense>
    </div>
  );
}
