import type { Metadata } from "next";
import { Suspense } from "react";
import { EventCalendar } from "@/features/events";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Lịch sự kiện" };

export default function CalendarPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Lịch sự kiện" />
      {/* Lịch dùng ngày giờ hiện tại khi dựng, nên phải nằm trong <Suspense>. */}
      <Suspense fallback={<Skeleton />}>
        <EventCalendar />
      </Suspense>
    </div>
  );
}
