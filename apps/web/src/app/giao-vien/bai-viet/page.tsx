import type { Metadata } from "next";
import { PostManager } from "@/features/posts";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Bài viết" };

export default function PostsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Bài viết của tôi" />
      <PostManager />
    </div>
  );
}
