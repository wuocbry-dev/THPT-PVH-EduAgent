"use client";

import type { HeroKind } from "@pvh/shared";
import { Film, ImageIcon } from "lucide-react";
import { useState } from "react";
import { cn } from "@/shared/ui";
import { HeroMediaPicker, type HeroMediaState } from "./hero-media-picker";

const KINDS = [
  { value: "image", label: "Ảnh", Icon: ImageIcon },
  { value: "video", label: "Video", Icon: Film },
] as const;

// Banner trang chủ là ảnh HOẶC video (bước 49): chọn loại nào thì chỉ hiện khung của loại đó; chưa có gì thì mở luôn hộp chọn.
// Giữ ba khoá site.hero_kind, site.hero_media_id, site.hero_video_id; mã của loại đang ẩn vẫn được gửi nên đổi qua lại không mất.
export function HeroMediaField({
  initial,
  disabled,
  media,
  onChange,
}: {
  initial: { kind: HeroKind; imageId: string; videoId: string };
  disabled: boolean;
  media: HeroMediaState;
  // Khung xem trước tính lại ngay theo lựa chọn (chưa lưu).
  onChange: (key: string, value: string) => void;
}) {
  const [kind, setKind] = useState<HeroKind>(initial.kind);
  const [imageId, setImageId] = useState(initial.imageId);
  const [videoId, setVideoId] = useState(initial.videoId);
  const [open, setOpen] = useState<"IMAGE" | "VIDEO" | null>(null);
  const isVideo = kind === "video";

  function chooseKind(next: HeroKind) {
    setKind(next);
    if (next === "image" ? !imageId : !videoId) setOpen(next === "image" ? "IMAGE" : "VIDEO");
  }
  function chooseImage(id: string) {
    setImageId(id);
    onChange("site.hero_media_id", id);
  }
  function chooseVideo(id: string) {
    setVideoId(id);
    onChange("site.hero_video_id", id);
  }

  const imagePicker = (
    <HeroMediaPicker
      kind="IMAGE"
      selected={imageId}
      onSelect={chooseImage}
      open={open === "IMAGE"}
      onOpenChange={(v) => setOpen(v ? "IMAGE" : null)}
      disabled={disabled}
      media={media}
      emptyLabel="Dùng ảnh tin mới nhất"
      emptyText="Chưa chọn: trang chủ dùng ảnh đại diện của tin mới nhất."
    />
  );

  return (
    <fieldset className="space-y-4">
      <legend className="mb-2 text-sm font-medium">Banner trang chủ</legend>
      <input type="hidden" name="site.hero_media_id" value={imageId} />
      <input type="hidden" name="site.hero_video_id" value={videoId} />
      <div className="inline-flex rounded-xl border border-field-border bg-surface p-1">
        {KINDS.map(({ value, label, Icon }) => (
          <label
            key={value}
            className={cn(
              "inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors duration-150 has-focus-visible:ring-2 has-focus-visible:ring-accent has-disabled:cursor-not-allowed has-disabled:opacity-60",
              kind === value ? "bg-primary text-primary-foreground" : "text-muted hover:text-foreground",
            )}
          >
            <input
              type="radio"
              name="site.hero_kind"
              value={value}
              checked={kind === value}
              onChange={() => chooseKind(value)}
              disabled={disabled}
              className="sr-only"
            />
            <Icon className="size-4" aria-hidden />
            {label}
          </label>
        ))}
      </div>

      {isVideo ? (
        <>
          <HeroMediaPicker
            kind="VIDEO"
            selected={videoId}
            onSelect={chooseVideo}
            open={open === "VIDEO"}
            onOpenChange={(v) => setOpen(v ? "VIDEO" : null)}
            disabled={disabled}
            media={media}
            emptyLabel="Chưa chọn video"
            emptyText="Chưa chọn video: banner tạm hiện ảnh."
          />
          <p className="text-sm text-muted">
            Video không có tiếng và chỉ tự phát trên màn hình lớn. Điện thoại và người bật giảm chuyển động/tiết kiệm dữ liệu chỉ thấy ảnh bìa kèm
            nút phát.
          </p>
          <details className="rounded-xl border border-border p-3">
            <summary className="cursor-pointer text-sm font-medium focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
              Ảnh bìa của video (tuỳ chọn)
            </summary>
            <div className="pt-3">{imagePicker}</div>
          </details>
        </>
      ) : (
        imagePicker
      )}
    </fieldset>
  );
}
