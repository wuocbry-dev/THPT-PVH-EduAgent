import type { Metadata } from "next";
import { Suspense } from "react";
import { StudentProfile } from "@/features/academic";
import { NotifySettingsCard } from "@/features/notify-email";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Hồ sơ" };

export default function StudentProfilePage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Hồ sơ của em" />
      <Suspense fallback={<Skeleton />}>
        <StudentProfile />
      </Suspense>
      <NotifySettingsCard student />
    </div>
  );
}
