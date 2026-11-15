import type { Metadata } from "next";
import { Suspense } from "react";
import { AuthHeading } from "@/features/auth";
import { VerifyEmailAction } from "@/features/notify-email";
import { Skeleton } from "@/shared/ui";

// Bước 43: link xác minh email (token trên URL) – noindex, robots chặn, không có trong sitemap, không ghi log request.
export const metadata: Metadata = { title: "Xác minh email", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function VerifyEmailPage() {
  return (
    <>
      <AuthHeading title="Xác minh email nhận thông báo" />
      <Suspense fallback={<Skeleton lines={2} />}>
        <VerifyEmailAction />
      </Suspense>
    </>
  );
}
