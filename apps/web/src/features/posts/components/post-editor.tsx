"use client";

import { AssistantPageMark } from "@/shared/lib/assistant-page";
import type { CreatePostRequest, PostAttachmentDto, PostDto } from "@pvh/shared";
import { Eye } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useState, type FormEvent } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { CategorySelect } from "@/features/categories";
import { MediaLibrary } from "@/features/media";
import { ShareToSocial } from "@/features/social";
import { mediaSrc } from "@/shared/lib/media-url";
import { createPost, getManagePost, updatePost } from "../api/posts-api";
import { AttachmentsField } from "./attachments-field";
import { PostActions } from "./post-actions";
import { PostRevisions } from "./post-revisions";
import { PostStatusBadge } from "./post-status-badge";
import { RichTextEditor } from "./rich-text-editor";
import { PostArticle, type ArticleData } from "./view/post-article";
import { Alert, Button, Dialog, errorClass, ErrorState, FormActions, Input, Skeleton, Textarea } from "@/shared/ui";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const articleOf = (post: PostDto): ArticleData => ({
  ...post,
  attachments: post.attachments.map((a) => ({ key: a.mediaId, ...a })),
});

// Trang soạn bài: tạo mới (không có postId) hoặc mở bài để sửa / duyệt / đăng.
export function PostEditor({ postId }: { postId?: string }) {
  const [post, setPost] = useState<PostDto | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!postId) return;
    let current = true;
    getManagePost(postId)
      .then((data) => current && setPost(data))
      .catch((err) => current && setError(errorText(err)));
    return () => {
      current = false;
    };
  }, [postId, version]);

  if (postId && !post) {
    return error ? (
      <ErrorState
        message={error}
        onRetry={() => {
          setError(null);
          setVersion((v) => v + 1);
        }}
      />
    ) : (
      <Skeleton />
    );
  }
  // key: nạp lại form khi bài đổi (vd. sau khi lưu hoặc chuyển trạng thái).
  // Bước 42: chatbot biết đang xem bài này ("tóm tắt bài này").
  return (
    <>
      {post && <AssistantPageMark page={{ kind: "post", id: post.id, title: post.title }} />}
      <PostForm key={post ? `${post.id}-${post.status}` : "new"} post={post} onPost={setPost} />
    </>
  );
}

function PostForm({ post, onPost }: { post: PostDto | null; onPost: (post: PostDto) => void }) {
  const base = usePortalBase();
  const router = useRouter();
  // Bước 36: người có post:edit:any chỉnh sửa bài chờ duyệt / đã hẹn giờ / đã đăng (`revise`): bấm "Chỉnh sửa bài" mới mở form.
  const canRevise = !!post && post.actions.includes("revise");
  const [revising, setRevising] = useState(false);
  const [revisionNote, setRevisionNote] = useState("");
  const editable = !post || post.actions.includes("edit") || (canRevise && revising);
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
    const body: CreatePostRequest & { revisionNote?: string | null } = {
      ...(canRevise ? { revisionNote: revisionNote.trim() || null } : {}),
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
            {post.publishAt && <span>Hẹn đăng: {formatDateTime(post.publishAt)}</span>}
            {post.publishedAt && <span>Đã đăng: {formatDateTime(post.publishedAt)}</span>}
          </div>
          {post.status === "REJECTED" && post.rejectReason && (
            <p className="rounded-xl border border-danger/40 bg-danger-soft p-3 text-sm text-danger">
              <b>Bị từ chối:</b> {post.rejectReason}
            </p>
          )}
          {post.revisedAt && <p className="text-sm text-muted">Cập nhật sau khi đăng lúc {formatDateTime(post.revisedAt)}</p>}
          <PostActions
            post={post}
            onChanged={onPost}
            onDeleted={() => router.replace(`${base}/bai-viet`)}
          />
          {(post.status === "PUBLISHED" || post.status === "SCHEDULED") && <ShareToSocial postId={post.id} />}
          {canRevise && !revising && (
            <Button variant="secondary" onClick={() => setRevising(true)}>
              Chỉnh sửa bài
            </Button>
          )}
          {canRevise && revising && (
            <Alert tone="info" title="Đang chỉnh sửa bài của người khác">
              Bài giữ nguyên trạng thái ({post.status === "PUBLISHED" ? "đã đăng: trang công khai cập nhật ngay khi lưu" : "chưa đăng"}); mỗi lần lưu tạo một phiên bản và tác
              giả được báo.
            </Alert>
          )}
        </div>
      )}

      {editable ? (
        <form onSubmit={onSubmit} className="space-y-4">
          <label className="block space-y-1 text-sm">
            <span>Tiêu đề</span>
            <Input
              name="title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              minLength={5}
              maxLength={255}
              
            />
          </label>
          <label className="block space-y-1 text-sm">
            <span>Sapo (tóm tắt, hiện in đậm dưới tiêu đề)</span>
            <Textarea
              name="summary"
              value={summary}
              onChange={(e) => setSummary(e.target.value)}
              rows={2}
              maxLength={500}
              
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
                <Button variant="ghost" onClick={() => setPickingThumbnail(true)}>
                  {thumbnail ? "Đổi ảnh" : "Chọn ảnh"}
                </Button>
                {thumbnail && (
                  <Button
                    
                    variant="ghost"
                    onClick={() => {
                      setThumbnail(null);
                      setThumbnailChanged(true);
                    }}
                  >
                    Bỏ ảnh
                  </Button>
                )}
              </div>
            </div>
            {thumbnail && (
              <label className="min-w-60 flex-1 space-y-1 text-sm">
                <span className="block">Chú thích ảnh đại diện</span>
                <Input
                  value={thumbnailCaption}
                  onChange={(e) => setThumbnailCaption(e.target.value)}
                  maxLength={300}
                  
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
          {canRevise && (
            <label className="block space-y-1 text-sm">
              <span>Ghi chú cho phiên bản (tuỳ chọn, vd. &ldquo;Sửa lỗi chính tả&rdquo;)</span>
              <Input value={revisionNote} onChange={(e) => setRevisionNote(e.target.value)} maxLength={300} />
            </label>
          )}
          {error && <p className={errorClass}>{error}</p>}
          <FormActions>
            <Button type="submit" disabled={pending}>
              {post ? "Lưu thay đổi" : "Lưu nháp"}
            </Button>
            <Button type="button" variant="secondary" onClick={() => setPreviewing(true)}>
              <Eye className="size-4" aria-hidden /> Xem trước
            </Button>
            {canRevise && (
              <Button type="button" variant="ghost" onClick={() => setRevising(false)}>
                Thôi sửa
              </Button>
            )}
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
                <PostArticle post={draft} measure />
              </div>
            </Dialog>
          )}
        </form>
      ) : (
        post && <PostArticle post={articleOf(post)} meta={post.categoryName ?? "Chưa phân loại"} />
      )}
      {post && <PostRevisions key={`${post.id}-${post.revisedAt ?? ""}-${post.title}-${post.content.length}`} post={post} onRestored={onPost} />}
    </div>
  );
}
