import type { Metadata } from "next";
import { Suspense } from "react";
import { SocialComposeNew } from "@/features/social";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Soạn bài mạng xã hội" };

export default function NewSocialPostPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Soạn bài mạng xã hội" back={{ href: "/bien-tap/mang-xa-hoi", label: "Mạng xã hội" }} />
      {/* Đọc ?bai= / ?su-kien= nên phải nằm trong <Suspense>. */}
      <Suspense fallback={<Skeleton />}>
        <SocialComposeNew />
      </Suspense>
    </div>
  );
}
