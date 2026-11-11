"use client";

import type { CreatePostRequest, PostAttachmentDto, PostDto } from "@pvh/shared";
import { Eye } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { CategorySelect } from "@/features/categories";
import { MediaLibrary } from "@/features/media";
import { mediaSrc } from "@/shared/lib/media-url";
import { buttonClass, errorClass, inputClass } from "@/shared/ui/form-styles";
import { createPost, getManagePost, updatePost } from "../api/posts-api";
import { AttachmentsField } from "./attachments-field";
import { PostActions } from "./post-actions";
import { PostStatusBadge } from "./post-status-badge";
import { RichTextEditor } from "./rich-text-editor";
import { PostArticle, type ArticleData } from "./view/post-article";
import { Button, Dialog, FormActions, Skeleton } from "@/shared/ui";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));
const formatTime = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });

const articleOf = (post: PostDto): ArticleData => ({
  ...post,
  attachments: post.attachments.map((a) => ({ key: a.mediaId, ...a })),
});

// Trang soạn bài: tạo mới (không có postId) hoặc mở bài để sửa / duyệt / đăng.
export function PostEditor({ postId }: { postId?: string }) {
  const [post, setPost] = useState<PostDto | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!postId) return;
    let current = true;
    getManagePost(postId)
      .then((data) => current && setPost(data))
      .catch((err) => current && setError(errorText(err)));
    return () => {
      current = false;
    };
  }, [postId]);

  if (postId && !post) {
    return error ? <p className={errorClass}>{error}</p> : <Skeleton />;
  }
  // key: nạp lại form khi bài đổi (vd. sau khi lưu hoặc chuyển trạng thái).
  return <PostForm key={post ? `${post.id}-${post.status}` : "new"} post={post} onPost={setPost} />;
}

function PostForm({ post, onPost }: { post: PostDto | null; onPost: (post: PostDto) => void }) {
  const base = usePortalBase();
  const router = useRouter();
  const editable = !post || post.actions.includes("edit");
  const [title, setTitle] = useState(post?.title ?? "");
  const [summary, setSummary] = useState(post?.summary ?? "");
  const [content, setContent] = useState(post?.content ?? "");
  const [categoryId, setCategoryId] = useState(post?.categoryId ?? "");
  // Ảnh đại diện chọn mới gửi theo id (server dựng URL); chưa đổi thì không gửi.
  const [thumbnail, setThumbnail] = useState<{ mediaId?: string; url: string } | null>(
    post?.thumbnailUrl ? { url: post.thumbnailUrl } : null,
  );
  const [thumbnailChanged, setThumbnailChanged] = useState(false);
  const [thumbnailCaption, setThumbnailCaption] = useState(post?.thumbnailCaption ?? "");
  const [attachments, setAttachments] = useState<PostAttachmentDto[]>(post?.attachments ?? []);
  const [pickingThumbnail, setPickingThumbnail] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const body: CreatePostRequest = {
      title,
      summary: summary.trim() || null,
      content,
      categoryId: categoryId || null,
      thumbnailCaption: thumbnailCaption.trim() || null,
      attachments: attachments.map(({ mediaId, name }) => ({ mediaId, name })),
      ...(thumbnailChanged ? { thumbnailMediaId: thumbnail?.mediaId ?? null } : {}),
    };
    setPending(true);
    setError(null);
    setSaved(false);
    try {
      if (post) {
        onPost(await updatePost(post.id, body));
        setSaved(true);
      } else {
        const created = await createPost(body);
        router.replace(`${base}/bai-viet/${created.id}`);
      }
    } catch (err) {
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  }

  const draft: ArticleData = {
    title: title || "(Chưa có tiêu đề)",
    summary: summary.trim() || null,
    content,
    thumbnailUrl: thumbnail?.url ?? null,
    thumbnailCaption: thumbnailCaption.trim() || null,
    attachments: attachments.map((a) => ({ key: a.mediaId, ...a })),
  };

  return (
    <div className="max-w-4xl space-y-4">
      {post && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <PostStatusBadge status={post.status} />
            <span className="text-muted">Tác giả: {post.authorName}</span>
            {post.source === "TELEGRAM" && (
              <span className="rounded-xl bg-primary-soft px-1.5 py-0.5 text-xs text-primary">Tạo qua Telegram</span>
            )}
            {post.publishAt && <span>Hẹn đăng: {formatTime(post.publishAt)}</span>}
            {post.publishedAt && <span>Đã đăng: {formatTime(post.publishedAt)}</span>}
          </div>
          {post.status === "REJECTED" && post.rejectReason && (
            <p className="rounded-xl border border-danger/40 bg-danger-soft p-3 text-sm text-danger">
              <b>Bị từ chối:</b> {post.rejectReason}
            </p>
          )}
          <PostActions
            post={post}
            onChanged={onPost}
            onDeleted={() => router.replace(`${base}/bai-viet`)}
          />
        </div>
      )}

      {editable ? (
        <form onSubmit={onSubmit} className="space-y-4">
          <label className="block space-y-1 text-sm">
            <span>Tiêu đề</span>
            <input
              name="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              minLength={5}
              maxLength={255}
              className={inputClass}
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Sapo (tóm tắt, hiện in đậm dưới tiêu đề)</span>
            <textarea
              name="summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={2}
              maxLength={500}
              className={inputClass}
            />
          </label>
          <div className="flex flex-wrap items-end gap-6">
            <label className="space-y-1 text-sm">
              <span className="block">Chuyên mục</span>
              <CategorySelect value={categoryId} onChange={setCategoryId} emptyLabel="— Chưa phân loại —" />
            </label>
            <div className="space-y-1 text-sm">
              <span className="block">Ảnh đại diện</span>
              <div className="flex items-center gap-2">
                {thumbnail && (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={mediaSrc(thumbnail.url)} alt="" className="h-12 w-20 rounded-xl object-cover" />
                )}
                <button type="button" className="underline" onClick={() => setPickingThumbnail(true)}>
                  {thumbnail ? "Đổi ảnh" : "Chọn ảnh"}
                </button>
                {thumbnail && (
                  <button
                    type="button"
                    className="underline"
                    onClick={() => {
                      setThumbnail(null);
                      setThumbnailChanged(true);
                    }}
                  >
                    Bỏ ảnh
                  </button>
                )}
              </div>
            </div>
            {thumbnail && (
              <label className="min-w-60 flex-1 space-y-1 text-sm">
                <span className="block">Chú thích ảnh đại diện</span>
                <input
                  value={thumbnailCaption}
                  onChange={(e) => setThumbnailCaption(e.target.value)}
                  maxLength={300}
                  className={inputClass}
                />
              </label>
            )}
          </div>
          {pickingThumbnail && (
            <MediaLibrary
              kind="IMAGE"
              onClose={() => setPickingThumbnail(false)}
              onSelect={(media) => {
                setThumbnail({ mediaId: media.id, url: media.url });
                setThumbnailChanged(true);
                setPickingThumbnail(false);
              }}
            />
          )}
          <div className="space-y-1 text-sm">
            <span>Nội dung</span>
            <RichTextEditor initialHtml={content} onChange={setContent} defaultAlt={title} />
          </div>
          <AttachmentsField value={attachments} onChange={setAttachments} />
          {error && <p className={errorClass}>{error}</p>}
          <FormActions>
            <button type="submit" disabled={pending} className={`${buttonClass} w-auto`}>
              {post ? "Lưu thay đổi" : "Lưu nháp"}
            </button>
            <Button type="button" variant="secondary" onClick={() => setPreviewing(true)}>
              <Eye className="size-4" aria-hidden /> Xem trước
            </Button>
            {saved && <p className="text-sm text-success" role="status">Đã lưu.</p>}
          </FormActions>
          {previewing && (
            <Dialog
              open
              onClose={() => setPreviewing(false)}
              title="Xem trước bài viết"
              description="Hiển thị giống trang công khai. Ảnh và nội dung vẫn được server kiểm tra lại khi lưu."
              className="w-[min(52rem,calc(100vw-2rem))]"
            >
              <div className="max-h-[70dvh] overflow-y-auto">
                <PostArticle post={draft} />
              </div>
            </Dialog>
          )}
        </form>
      ) : (
        post && <PostArticle post={articleOf(post)} meta={post.categoryName ?? "Chưa phân loại"} />
      )}
    </div>
  );
}
