import type { Metadata } from "next";
import { Suspense } from "react";
import { SocialPosts } from "@/features/social";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Mạng xã hội" };

export default function SocialPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Mạng xã hội" description="Chia sẻ bài website, sự kiện toàn trường hoặc bài tự do lên Facebook (tự đăng) và Zalo (đăng tay theo nhắc)." />
      <Suspense fallback={<Skeleton />}>
        <SocialPosts />
      </Suspense>
    </div>
  );
}
