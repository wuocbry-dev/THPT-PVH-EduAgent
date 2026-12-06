import type { Metadata } from "next";
import { Suspense } from "react";
import { SocialPostDetail } from "@/features/social";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Bài mạng xã hội" };

export default function SocialPostPage({ params }: PageProps<"/bien-tap/mang-xa-hoi/[id]">) {
  return (
    <div className="space-y-6">
      <PageHeader title="Bài mạng xã hội" back={{ href: "/bien-tap/mang-xa-hoi", label: "Mạng xã hội" }} />
      <Suspense fallback={<Skeleton />}>
        <SocialPostById params={params} />
      </Suspense>
    </div>
  );
}

// Đọc params trong <Suspense> (cacheComponents).
async function SocialPostById({ params }: Pick<PageProps<"/bien-tap/mang-xa-hoi/[id]">, "params">) {
  const { id } = await params;
  return <SocialPostDetail id={id} />;
}
