"use client";

import { SOCIAL_CHANNEL_NAMES, type SocialAccountsDto, type SocialPostDto, type SocialSourceKind, type SocialSourcePreviewDto } from "@pvh/shared";
import { Copy, Download, ExternalLink } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Button, buttonStyles, DataState, Section, useConfirm, usePrompt, useToast } from "@/shared/ui";
import { cancelSocialPost, getSocialAccounts, getSocialPost, getSocialSource, markZaloDone, removeFromFacebook, skipZalo } from "../api/social-api";
import { SocialComposer } from "./social-composer";
import { SocialStatusBadge, STATUS_TONE } from "./social-status";

async function loadNew({ kind, id }: { kind: SocialSourceKind; id: string | null }) {
  const [preview, accounts] = await Promise.all([getSocialSource({ kind, id }), getSocialAccounts()]);
  return { preview, accounts };
}

// /…/mang-xa-hoi/moi?bai=<id> | ?su-kien=<id> | (trống = bài tự do). Đọc searchParams nên phải nằm trong <Suspense>.
export function SocialComposeNew() {
  const params = useSearchParams();
  const postId = params.get("bai");
  const eventId = params.get("su-kien");
  const arg = postId ? { kind: "POST" as const, id: postId } : eventId ? { kind: "EVENT" as const, id: eventId } : { kind: "FREE" as const, id: null };
  const { data, error, reload } = useData(loadNew, arg);
  return (
    <DataState loading={!data && !error} error={error} onRetry={reload}>
      {data && <SocialComposer preview={data.preview} accounts={data.accounts} />}
    </DataState>
  );
}

async function loadPost(id: string): Promise<{ post: SocialPostDto; preview: SocialSourcePreviewDto | null; accounts: SocialAccountsDto }> {
  const [post, accounts] = await Promise.all([getSocialPost(id), getSocialAccounts()]);
  const { kind, id: sourceId } = post.source;
  // Nguồn đã bị xoá thì không còn ảnh/lần chia sẻ để hiện; vẫn xem được bài.
  const preview = kind === "FREE" || sourceId ? await getSocialSource({ kind, id: sourceId }).catch(() => null) : null;
  return { post, preview, accounts };
}

const isZaloLink = (value: string) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && (url.hostname === "zalo.me" || url.hostname.endsWith(".zalo.me"));
  } catch {
    return false;
  }
};

// Trang chi tiết /…/mang-xa-hoi/<id>: trạng thái từng kênh, thao tác theo trạng thái, và form sửa khi còn sửa được.
export function SocialPostDetail({ id }: { id: string }) {
  const { data, error, reload } = useData(loadPost, id);
  const confirm = useConfirm();
  const prompt = usePrompt();
  const toast = useToast();

  const run = useCallback(
    async (action: () => Promise<unknown>, done: string) => {
      try {
        await action();
        toast.success(done);
        reload();
      } catch (err) {
        toast.error(errorText(err));
      }
    },
    [reload, toast],
  );

  const post = data?.post;
  const facebook = post?.targets.find((t) => t.channel === "FACEBOOK");
  const zalo = post?.targets.find((t) => t.channel === "ZALO");

  async function onCancel() {
    if (!post) return;
    const ok = await confirm({ title: "Huỷ hẹn đăng?", message: "Các kênh chưa đăng sẽ không được đăng nữa. Muốn đăng lại thì soạn bài mới.", confirmLabel: "Huỷ hẹn", tone: "danger" });
    if (ok) await run(() => cancelSocialPost(post.id), "Đã huỷ hẹn đăng.");
  }
  async function onRemoveFacebook() {
    if (!post) return;
    const ok = await confirm({ title: "Gỡ bài trên Facebook?", message: "Bài sẽ bị xoá khỏi Fanpage, không khôi phục được.", confirmLabel: "Gỡ bài", tone: "danger" });
    if (ok) await run(() => removeFromFacebook(post.id), "Đã gỡ bài trên Facebook.");
  }
  async function onCopyZalo() {
    if (!zalo) return;
    try {
      await navigator.clipboard.writeText([zalo.title, zalo.text].filter(Boolean).join("\n\n"));
      toast.success("Đã sao chép chữ Zalo.");
    } catch {
      toast.error("Trình duyệt không cho sao chép. Hãy bôi đen chữ và sao chép tay.");
    }
  }
  async function onZaloDone() {
    if (!post) return;
    const url = await prompt({
      title: "Đã đăng lên Zalo",
      label: "Liên kết bài trên Zalo (tuỳ chọn)",
      hint: "Chỉ nhận liên kết https://…zalo.me. Để trống nếu không có.",
      maxLength: 300,
      confirmLabel: "Xác nhận đã đăng",
    });
    if (url === null) return;
    if (url && !isZaloLink(url)) return toast.error("Liên kết phải là https:// thuộc zalo.me.");
    await run(() => markZaloDone(post.id, url || null), "Đã ghi nhận bài Zalo.");
  }
  async function onZaloSkip() {
    if (!post) return;
    const ok = await confirm({ title: "Bỏ qua bài Zalo?", message: "Bài sẽ không được nhắc đăng lên Zalo nữa.", confirmLabel: "Bỏ qua", tone: "danger" });
    if (ok) await run(() => skipZalo(post.id), "Đã bỏ qua bài Zalo.");
  }

  return (
    <DataState loading={!data && !error} error={error} onRetry={reload}>
      {data && post && (
        <div className="space-y-8">
          <Section
            title="Trạng thái"
            actions={
              post.canCancel ? (
                <Button variant="danger" size="sm" onClick={onCancel}>
                  Huỷ hẹn
                </Button>
              ) : undefined
            }
          >
            <div className="space-y-3 text-sm">
              <p className="flex flex-wrap items-center gap-2">
                <SocialStatusBadge status={post.status} />
                {post.publishAt && <span>Giờ đăng: {formatDateTime(post.publishAt)}</span>}
                <span className="text-muted">{post.scheduledByName ? `Hẹn bởi ${post.scheduledByName}` : `Soạn bởi ${post.createdByName}`}</span>
              </p>
              {post.cancelReason && <p className="text-muted">Lý do huỷ: {post.cancelReason}</p>}
              <ul className="divide-y divide-border rounded-2xl border border-border">
                {post.targets.map((t) => (
                  <li key={t.channel} className="flex flex-wrap items-center gap-2 p-3">
                    <span className="font-medium">{SOCIAL_CHANNEL_NAMES[t.channel]}</span>
                    <SocialStatusBadge status={t.status} />
                    {t.publishedAt && <span className="text-muted">{formatDateTime(t.publishedAt)}</span>}
                    {t.doneByName && <span className="text-muted">· đăng tay bởi {t.doneByName}</span>}
                    {t.lastError && <span className={STATUS_TONE[t.status] === "danger" ? "w-full text-danger" : "w-full text-muted"}>{t.lastError}</span>}
                    {t.externalUrl && (
                      <a href={t.externalUrl} target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: "ghost", size: "sm" })}>
                        <ExternalLink aria-hidden className="size-4" /> Mở bài
                      </a>
                    )}
                  </li>
                ))}
              </ul>
              {facebook?.status === "PUBLISHED" && facebook.externalUrl && (
                <Button variant="secondary" size="sm" onClick={onRemoveFacebook}>
                  Gỡ trên Facebook
                </Button>
              )}
            </div>
          </Section>

          {zalo && (zalo.status === "REMINDED" || zalo.status === "SCHEDULED") && (
            <Section title="Đăng tay lên Zalo" description="Sao chép chữ, tải ảnh thẻ rồi đăng lên trang Zalo của trường; xong thì bấm “Đã đăng lên Zalo”.">
              <div className="space-y-3">
                {zalo.status === "SCHEDULED" && <Alert tone="info">Đúng giờ đăng hệ thống sẽ nhắc bạn. Có thể chuẩn bị trước ở đây.</Alert>}
                <div className="rounded-2xl border border-border p-4 text-sm">
                  <p className="font-semibold">{zalo.title}</p>
                  <p className="mt-2 whitespace-pre-line">{zalo.text}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={onCopyZalo}>
                    <Copy aria-hidden className="size-4" /> Sao chép chữ
                  </Button>
                  {post.cardUrl && (
                    <a href={mediaSrc(post.cardUrl)} download target="_blank" rel="noopener noreferrer" className={buttonStyles({ variant: "secondary", size: "sm" })}>
                      <Download aria-hidden className="size-4" /> Tải ảnh
                    </a>
                  )}
                  {zalo.status === "REMINDED" && (
                    <>
                      <Button size="sm" onClick={onZaloDone}>
                        Đã đăng lên Zalo
                      </Button>
                      <Button variant="ghost" size="sm" onClick={onZaloSkip}>
                        Bỏ qua
                      </Button>
                    </>
                  )}
                </div>
              </div>
            </Section>
          )}

          {post.canEdit && data.preview ? (
            <SocialComposer key={post.updatedAt} preview={data.preview} accounts={data.accounts} post={post} onSaved={reload} />
          ) : (
            post.cardUrl && (
              <Section title="Ảnh thẻ">
                {/* eslint-disable-next-line @next/next/no-img-element -- ảnh thẻ trong kho của hệ thống */}
                <img src={mediaSrc(post.cardUrl)} alt="Ảnh thẻ của bài" className="w-full max-w-xs rounded-xl border border-border" />
              </Section>
            )
          )}
        </div>
      )}
    </DataState>
  );
}
