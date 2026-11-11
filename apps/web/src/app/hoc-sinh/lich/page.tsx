import type { Metadata } from "next";
import { Suspense } from "react";
import { EventCalendar } from "@/features/events";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Lịch" };

export default function StudentCalendarPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Lịch sự kiện" description="Sự kiện của trường và các sự kiện dành riêng cho khối, lớp của em." />
      {/* Lịch dùng ngày giờ hiện tại khi dựng, nên phải nằm trong <Suspense>. */}
      <Suspense fallback={<Skeleton />}>
        <EventCalendar />
      </Suspense>
    </div>
  );
}
