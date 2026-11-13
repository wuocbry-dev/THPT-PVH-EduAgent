import type { PublicPostDto } from "@pvh/shared";
import { env } from "@/shared/config/env";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { Breadcrumbs } from "@/shared/ui";
import { PostArticle } from "./view/post-article";
import { RelatedPosts } from "./view/related-posts";
import { ShareButtons } from "./view/share-buttons";
import { ViewCounter } from "./view-counter";

// Trang chi tiết bài: sapo, ảnh đại diện có chú thích, nội dung (đã lọc XSS ở server), tệp đính kèm, chia sẻ,
// bài liên quan.
export function PublicPostView({ post }: { post: PublicPostDto }) {
  const path = `/tin-tuc/${post.slug}`;
  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <PostArticle
        before={
          <Breadcrumbs
            items={[
              { label: "Tin tức", href: "/tin-tuc" },
              ...(post.categoryName && post.categorySlug
                ? [{ label: post.categoryName, href: `/tin-tuc?category=${post.categorySlug}` }]
                : []),
            ]}
          />
        }
        meta={
          <>
            <time dateTime={post.publishedAt}>{formatDate(post.publishedAt)}</time> · {post.authorName} ·{" "}
            {post.viewCount.toLocaleString("vi-VN")} lượt xem
            {post.revisedAt && (
              <>
                {" "}
                · Cập nhật lúc <time dateTime={post.revisedAt}>{formatDateTime(post.revisedAt)}</time>
              </>
            )}
          </>
        }
        post={{
          ...post,
          attachments: post.attachments.map((a) => ({
            key: a.id,
            name: a.name,
            mimeType: a.mimeType,
            size: a.size,
            href: `${env.apiUrl}/public/posts/${encodeURIComponent(post.slug)}/attachments/${a.id}`,
          })),
        }}
      />
      <hr className="border-border" />
      <ShareButtons title={post.title} path={path} />
      <RelatedPosts posts={post.related} />
      <ViewCounter slug={post.slug} />
    </div>
  );
}
