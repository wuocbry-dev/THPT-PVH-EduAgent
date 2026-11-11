import type { ReactNode } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { AttachmentList, type AttachmentItem } from "./attachment-list";
import { RichContent } from "./rich-content";

export interface ArticleData {
  title: string;
  // Sapo (in đậm dưới tiêu đề).
  summary: string | null;
  content: string;
  thumbnailUrl: string | null;
  thumbnailCaption: string | null;
  attachments: AttachmentItem[];
}

// Phần thân bài dùng chung cho trang xem công khai và nút "Xem trước" trong trình soạn: hai nơi hiển thị giống hệt nhau.
export function PostArticle({ post, meta, before }: { post: ArticleData; meta?: ReactNode; before?: ReactNode }) {
  return (
    <article className="space-y-4">
      {before}
      <h1 className="text-3xl font-bold leading-tight text-navy">{post.title}</h1>
      {meta && <p className="text-sm text-muted">{meta}</p>}
      {post.summary && <p className="text-lg font-semibold leading-relaxed">{post.summary}</p>}
      {post.thumbnailUrl && (
        <figure className="space-y-2">
          {/* Ảnh từ API khác nguồn gốc; không dùng next/image để khỏi phải khai báo remotePatterns. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={mediaSrc(post.thumbnailUrl)} alt={post.thumbnailCaption ?? post.title} className="w-full rounded-2xl" />
          {post.thumbnailCaption && <figcaption className="text-center text-sm italic text-muted">{post.thumbnailCaption}</figcaption>}
        </figure>
      )}
      <RichContent html={post.content} />
      <AttachmentList items={post.attachments} />
    </article>
  );
}
