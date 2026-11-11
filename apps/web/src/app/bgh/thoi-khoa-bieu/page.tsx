import type { Metadata } from "next";
import { TimetableManager } from "@/features/timetable";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Thời khoá biểu" };

export default function TimetablePage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Thời khoá biểu" className="print:hidden" />
      <TimetableManager />
    </div>
  );
}
