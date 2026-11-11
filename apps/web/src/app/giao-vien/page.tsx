import type { Metadata } from "next";
import { Suspense } from "react";
import { TeacherHome } from "@/features/academic";
import { DashboardCards } from "@/features/system";
import { DeadlineList } from "@/features/tasks";
import { TodayTimetable } from "@/features/timetable";
import { PageHeader, Section, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Tổng quan" };

// Tổng quan giáo viên: việc cần làm ngay trước (tiết dạy hôm nay, việc quá hạn, việc 48 giờ tới), rồi lớp chủ nhiệm và lối tắt.
export default function TeacherHomePage() {
  return (
    <div className="space-y-8">
      <PageHeader title="Tổng quan" />
      <Section title="Tiết dạy hôm nay">
        <TodayTimetable href="/giao-vien/thoi-khoa-bieu" />
      </Section>
      <Suspense fallback={<Skeleton variant="tiles" lines={1} />}>
        <DashboardCards base="/giao-vien" groups={["tasks"]} />
      </Suspense>
      <Section title="Việc của tôi trong 48 giờ tới">
        <Suspense fallback={<Skeleton />}>
          <DeadlineList />
        </Suspense>
      </Section>
      <Suspense fallback={<Skeleton />}>
        <TeacherHome />
      </Suspense>
    </div>
  );
}
