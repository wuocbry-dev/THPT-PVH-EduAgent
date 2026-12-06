import type { Metadata } from "next";
import { Suspense } from "react";
import { SocialCalendarPage } from "@/features/social";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Lịch nội dung" };

export default function ContentCalendarPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Lịch nội dung"
        description="Dịp lễ (ngày do hệ thống tính, cả âm lịch), bài mạng xã hội đã hẹn và nháp soạn sẵn. Trước dịp 7 ngày và 1 ngày hệ thống nhắc kèm nháp; nháp chỉ là nháp, không tự đăng."
        back={{ href: "/bien-tap/mang-xa-hoi", label: "Mạng xã hội" }}
      />
      <Suspense fallback={<Skeleton />}>
        <SocialCalendarPage />
      </Suspense>
    </div>
  );
}
