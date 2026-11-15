import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthHeading } from "@/features/auth";
import { UnsubscribeAction } from "@/features/notify-email";
import { Skeleton } from "@/shared/ui";

// Bước 43: huỷ nhận một loại email (token mờ trên URL) – mở trang không đổi gì, phải bấm nút; noindex, robots chặn.
export const metadata: Metadata = { title: "Ngừng nhận email", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function UnsubscribeEmailPage() {
  return (
    <>
      <AuthHeading title="Ngừng nhận email thông báo" />
      <Suspense fallback={<Skeleton lines={2} />}>
        <UnsubscribeAction />
      </Suspense>
    </>
  );
}
