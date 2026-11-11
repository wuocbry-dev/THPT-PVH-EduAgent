import type { Metadata } from "next";
import { Suspense } from "react";
import { PostEditor } from "@/features/posts";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Viết bài mới" };

export default function NewPostPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Viết bài mới" />
      {/* Trình soạn thảo dùng giá trị ngẫu nhiên khi dựng, nên phải nằm trong <Suspense>. */}
      <Suspense fallback={<Skeleton />}>
        <PostEditor />
      </Suspense>
    </div>
  );
}
