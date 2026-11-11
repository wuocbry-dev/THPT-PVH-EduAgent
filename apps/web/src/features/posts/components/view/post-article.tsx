import type { ReactNode } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { CoverImage } from "@/shared/ui";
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
      <h1 className="text-3xl font-bold tracking-tight text-navy sm:text-4xl">{post.title}</h1>
      {meta && <p className="text-sm text-muted">{meta}</p>}
      {post.summary && <p className="text-lg leading-relaxed font-semibold text-foreground">{post.summary}</p>}
      {post.thumbnailUrl && (
        <figure className="space-y-2">
          <CoverImage src={mediaSrc(post.thumbnailUrl)} alt={post.thumbnailCaption ?? post.title} label="Không tải được ảnh" loading="eager" className="w-full rounded-2xl" />
          {post.thumbnailCaption && <figcaption className="text-center text-sm italic text-muted">{post.thumbnailCaption}</figcaption>}
        </figure>
      )}
      <RichContent html={post.content} />
      <AttachmentList items={post.attachments} />
    </article>
  );
}
