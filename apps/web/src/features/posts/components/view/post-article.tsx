import { imageShape, isUprightShape } from "@pvh/shared";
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
  // Bước 50: kích thước ảnh đại diện (trang công khai); ảnh dọc không kéo dài cả màn hình.
  thumbnailWidth?: number | null;
  thumbnailHeight?: number | null;
  attachments: AttachmentItem[];
}

// Phần thân bài dùng chung cho trang xem công khai và nút "Xem trước" trong trình soạn: hai nơi hiển thị giống hệt nhau.
// `measure`: xem trước của trình soạn (ảnh chưa có kích thước từ API được đo trong trình duyệt).
export function PostArticle({ post, meta, before, measure = false }: { post: ArticleData; meta?: ReactNode; before?: ReactNode; measure?: boolean }) {
  const upright = isUprightShape(imageShape(post.thumbnailWidth, post.thumbnailHeight));
  return (
    <article className="space-y-4">
      {before}
      <h1 className="text-3xl font-bold tracking-tight text-navy sm:text-4xl">{post.title}</h1>
      {meta && <p className="text-sm text-muted">{meta}</p>}
      {post.summary && <p className="text-lg leading-relaxed font-semibold text-foreground">{post.summary}</p>}
      {post.thumbnailUrl && (
        <figure className="space-y-2">
          <CoverImage src={mediaSrc(post.thumbnailUrl)} alt={post.thumbnailCaption ?? post.title} label="Không tải được ảnh" loading="eager"
            width={post.thumbnailWidth ?? undefined}
            height={post.thumbnailHeight ?? undefined}
            className={upright ? "mx-auto max-h-[70svh] w-auto max-w-full rounded-2xl" : "w-full rounded-2xl"}
          />
          {post.thumbnailCaption && <figcaption className="text-center text-sm italic text-muted">{post.thumbnailCaption}</figcaption>}
        </figure>
      )}
      <RichContent html={post.content} measure={measure} />
      <AttachmentList items={post.attachments} />
    </article>
  );
}
