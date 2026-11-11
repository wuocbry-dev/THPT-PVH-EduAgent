import type { Metadata } from "next";
import { MyTimetable } from "@/features/timetable";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Thời khoá biểu" };

export default function TimetablePage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Thời khoá biểu của tôi" className="print:hidden" />
      <MyTimetable withUnavailability />
    </div>
  );
}
