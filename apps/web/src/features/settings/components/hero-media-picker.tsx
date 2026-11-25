"use client";

import {
  HERO_VIDEO_MAX_BYTES,
  MEDIA_IMAGE_MAX_BYTES,
  MEDIA_IMAGE_MIME_TYPES,
  MEDIA_VIDEO_MIME_TYPES,
} from "@pvh/shared";
import { Check, Images, Trash2, Upload, X } from "lucide-react";
import { useRef, useState, type ChangeEvent } from "react";
import { formatDate } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { Alert, Button, cn, CoverImage, Dialog, ErrorState, Skeleton, useConfirm, useToast } from "@/shared/ui";
import { deleteSiteMedia, uploadSiteMedia, type HeroMediaItem } from "../api/settings-api";

const mb = (bytes: number) => `${(bytes / 1024 / 1024).toLocaleString("vi-VN", { maximumFractionDigits: 1 })} MB`;
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

export interface HeroMediaState {
  items: HeroMediaItem[] | null;
  error: string | null;
  retry: () => void;
  // Vừa tải lên xong / vừa xoá một tệp tải riêng cho banner.
  onUploaded: (item: HeroMediaItem) => void;
  onDeleted: (mediaId: string) => void;
}

type Kind = HeroMediaItem["kind"];

const ACCEPT: Record<Kind, string> = { IMAGE: MEDIA_IMAGE_MIME_TYPES.join(","), VIDEO: MEDIA_VIDEO_MIME_TYPES.join(",") };
const MAX_BYTES: Record<Kind, number> = { IMAGE: MEDIA_IMAGE_MAX_BYTES, VIDEO: HERO_VIDEO_MAX_BYTES };
const LIMIT_TEXT: Record<Kind, string> = {
  IMAGE: "JPEG, PNG, WebP hoặc GIF, tối đa 10 MB.",
  VIDEO: "MP4 hoặc WebM, tối đa 20 MB; nên 720p hoặc 1080p, 10–30 giây.",
};

const describe = (item: HeroMediaItem) =>
  item.source === "post" ? `trong bài: ${item.postTitle}` : `tải lên ${formatDate(item.createdAt)}`;

// Nút tải một ảnh/video từ máy lên (kèm phần trăm). Ô chọn tệp nằm ngay trong nút nên dùng được cả trong hộp thoại.
function UploadButton({ kind, onDone, variant }: { kind: Kind; onDone: (item: HeroMediaItem) => void; variant: "primary" | "secondary" }) {
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [percent, setPercent] = useState<number | null>(null);

  async function onChange(e: ChangeEvent<HTMLInputElement>) {
    const el = e.currentTarget;
    const file = el.files?.[0];
    if (!file) return;
    if (!ACCEPT[kind].split(",").includes(file.type)) {
      toast.error(`Tệp không đúng loại. Chỉ nhận ${LIMIT_TEXT[kind]}`);
    } else if (file.size > MAX_BYTES[kind]) {
      toast.error(`Tệp nặng ${mb(file.size)}, quá ${MAX_BYTES[kind] / 1024 / 1024} MB. Hãy nén lại rồi tải lên.`);
    } else {
      setPercent(0);
      try {
        const item = await uploadSiteMedia(file, setPercent);
        toast.success("Đã tải lên. Bấm Lưu cấu hình để dùng.");
        onDone(item);
      } catch (err) {
        toast.error(errorText(err));
      } finally {
        setPercent(null);
      }
    }
    // Cho phép chọn lại đúng tệp vừa chọn.
    el.value = "";
  }

  return (
    <>
      <input ref={input} type="file" accept={ACCEPT[kind]} hidden onChange={(e) => void onChange(e)} />
      <Button variant={variant} size="sm" disabled={percent !== null} onClick={() => input.current?.click()}>
        <Upload className="size-4" aria-hidden />
        {percent !== null ? `Đang tải lên ${percent}%` : `Tải ${kind === "VIDEO" ? "video" : "ảnh"} từ máy lên`}
      </Button>
    </>
  );
}

function Thumb({ item, className }: { item: HeroMediaItem; className: string }) {
  return item.kind === "VIDEO" ? (
    <video src={mediaSrc(item.url)} preload="metadata" muted playsInline aria-hidden className={cn("bg-black object-cover", className)} />
  ) : (
    <CoverImage src={mediaSrc(item.url)} label="Ảnh" compact className={className} />
  );
}

// Khung chọn ảnh hoặc video banner (bước 49): xem media đang chọn, tải từ máy lên, hoặc chọn có sẵn (tệp đã tải lên cho banner
// và media của các bài đã đăng). Giá trị do HeroMediaField giữ.
export function HeroMediaPicker({
  kind,
  selected,
  onSelect,
  open,
  onOpenChange,
  disabled,
  media,
  emptyLabel,
  emptyText,
}: {
  kind: Kind;
  selected: string;
  onSelect: (mediaId: string) => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled: boolean;
  media: HeroMediaState;
  emptyLabel: string;
  emptyText: string;
}) {
  const ask = useConfirm();
  const toast = useToast();
  const items = media.items?.filter((i) => i.kind === kind) ?? null;
  const current = items?.find((i) => i.mediaId === selected) ?? null;
  const noun = kind === "VIDEO" ? "video" : "ảnh";
  const groups = [
    { title: "Đã tải lên cho banner", list: items?.filter((i) => i.source === "site") ?? [] },
    { title: "Trong các bài đã đăng", list: items?.filter((i) => i.source === "post") ?? [] },
  ].filter((g) => g.list.length > 0);

  function uploaded(item: HeroMediaItem) {
    media.onUploaded(item);
    onSelect(item.mediaId);
    onOpenChange(false);
  }

  async function remove(item: HeroMediaItem) {
    const ok = await ask({
      title: `Xoá ${noun} đã tải lên?`,
      message: "Tệp bị xoá hẳn khỏi kho, không khôi phục được.",
      confirmLabel: "Xoá",
      tone: "danger",
    });
    if (!ok) return;
    try {
      await deleteSiteMedia(item.mediaId);
      media.onDeleted(item.mediaId);
      if (item.mediaId === selected) onSelect("");
      toast.success("Đã xoá tệp.");
    } catch (err) {
      toast.error(errorText(err));
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        {current ? (
          <Thumb item={current} className="aspect-video w-full rounded-xl border border-border sm:w-64" />
        ) : (
          <CoverImage src={null} label={emptyLabel} className="aspect-video w-full rounded-xl border border-border sm:w-64" />
        )}
        <div className="min-w-0 space-y-2 text-sm">
          <p className="text-muted">
            {current ? (
              <>
                Đang chọn {noun} {describe(current)} ({mb(current.size)}).
              </>
            ) : selected && !media.items && !media.error ? (
              `Đang tải ${noun} đã chọn…`
            ) : (
              emptyText
            )}
          </p>
          {!disabled && (
            <>
              <div className="flex flex-wrap gap-2">
                <UploadButton kind={kind} onDone={uploaded} variant="primary" />
                <Button variant="secondary" size="sm" onClick={() => onOpenChange(true)}>
                  <Images className="size-4" aria-hidden />
                  Chọn {noun} có sẵn
                </Button>
                {selected && (
                  <Button variant="ghost" size="sm" onClick={() => onSelect("")}>
                    <X className="size-4" aria-hidden />
                    Bỏ chọn
                  </Button>
                )}
              </div>
              <p className="text-xs text-muted">{LIMIT_TEXT[kind]}</p>
            </>
          )}
        </div>
      </div>
      {selected !== "" && items !== null && !current && (
        <Alert tone="warning">
          {kind === "VIDEO" ? "Video" : "Ảnh"} đã chọn không còn (tệp đã xoá hoặc bài đã gỡ). Hãy chọn {noun} khác rồi lưu cấu hình.
        </Alert>
      )}

      <Dialog
        open={open}
        onClose={() => onOpenChange(false)}
        title={`Chọn ${noun} banner trang chủ`}
        description={`Tải ${noun} từ máy lên, hoặc chọn ${noun} đã tải lên và ${noun} trong các bài đã đăng.`}
        size="lg"
      >
        <div className="space-y-5">
          <div className="flex flex-wrap items-center gap-3">
            <UploadButton kind={kind} onDone={uploaded} variant="primary" />
            <span className="text-xs text-muted">{LIMIT_TEXT[kind]}</span>
          </div>
          {media.error ? (
            <ErrorState message={media.error} onRetry={media.retry} />
          ) : items === null ? (
            <Skeleton variant="tiles" lines={4} label={`Đang tải ${noun}…`} />
          ) : groups.length === 0 ? (
            <p className="text-sm text-muted">Chưa có {noun} nào. Bấm nút ở trên để tải {noun} từ máy lên.</p>
          ) : (
            groups.map((g) => (
              <section key={g.title} className="space-y-2">
                <h3 className="text-sm font-semibold text-navy">{g.title}</h3>
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4">
                  {g.list.map((item) => {
                    const active = item.mediaId === selected;
                    const tooBig = kind === "VIDEO" && item.size > HERO_VIDEO_MAX_BYTES;
                    return (
                      <li key={item.mediaId} className="relative">
                        <button
                          type="button"
                          aria-pressed={active}
                          disabled={tooBig}
                          aria-label={`Chọn ${noun} ${describe(item)}${tooBig ? " (quá 20 MB)" : ""}`}
                          onClick={() => {
                            onSelect(item.mediaId);
                            onOpenChange(false);
                          }}
                          className={cn(
                            "relative block w-full overflow-hidden rounded-xl border-2 transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-50",
                            active ? "border-primary" : "border-transparent hover:border-primary-soft-border",
                          )}
                        >
                          <Thumb item={item} className="aspect-[4/3] w-full" />
                          {active && (
                            <span className="absolute top-1.5 left-1.5 grid size-6 place-items-center rounded-full bg-primary text-primary-foreground">
                              <Check className="size-4" aria-hidden />
                            </span>
                          )}
                          <span className="block truncate bg-surface px-2 py-1 text-left text-xs text-muted">
                            {mb(item.size)} · {item.source === "post" ? item.postTitle : formatDate(item.createdAt)}
                          </span>
                          {tooBig && <span className="block bg-surface px-2 pb-1 text-left text-xs text-warning">Quá 20 MB, cần nén lại</span>}
                        </button>
                        {item.source === "site" && !item.inUse && (
                          <Button
                            variant="secondary"
                            size="sm"
                            iconOnly
                            aria-label={`Xoá ${noun} ${describe(item)}`}
                            onClick={() => void remove(item)}
                            className="absolute top-1.5 right-1.5"
                          >
                            <Trash2 className="size-4" aria-hidden />
                          </Button>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))
          )}
        </div>
      </Dialog>
    </div>
  );
}
