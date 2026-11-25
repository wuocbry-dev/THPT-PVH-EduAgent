"use client";

import { heroConfigOf } from "@pvh/shared";
import { Play } from "lucide-react";
import { heroStyle, PREVIEW_HEIGHT } from "@/shared/lib/hero-style";
import { cn, CoverImage } from "@/shared/ui";

// Khung "Xem trước banner" ở trang Cấu hình (bước 49): tính lại theo giá trị ĐANG GÕ (chưa lưu cũng xem được), hai cỡ máy tính
// và điện thoại; đúng kiểu tràn màn hình/bằng bố cục, chiều cao, lớp phủ, điểm lấy nét, nhãn, câu giới thiệu. Không tự lưu gì.
export function HeroPreview({
  values,
  imageUrl,
  schoolName,
  videoUrl,
}: {
  values: Record<string, string | undefined>;
  imageUrl: string | null;
  schoolName: string;
  videoUrl: string | null;
}) {
  const config = heroConfigOf(values);
  return (
    <div className="space-y-3 rounded-2xl border border-border bg-surface-muted p-4">
      <div className="space-y-1">
        <h3 className="font-semibold text-navy">Xem trước banner</h3>
        <p className="text-sm text-muted">
          Theo giá trị đang chọn, chưa lưu. Chưa chọn ảnh thì trang chủ dùng ảnh đại diện của tin mới nhất (ở đây hiện khối navy).
        </p>
      </div>
      <div className="flex flex-col gap-6 lg:flex-row lg:items-start">
        <Frame label="Máy tính" mode="desktop" className="aspect-[16/10] w-full max-w-xl" {...{ config, imageUrl, schoolName, videoUrl }} />
        <Frame label="Điện thoại" mode="mobile" className="aspect-[9/17] w-44 shrink-0" {...{ config, imageUrl, schoolName, videoUrl }} />
      </div>
    </div>
  );
}

function Frame({
  label,
  mode,
  className,
  config,
  imageUrl,
  schoolName,
  videoUrl,
}: {
  label: string;
  mode: "desktop" | "mobile";
  className: string;
  config: ReturnType<typeof heroConfigOf>;
  imageUrl: string | null;
  schoolName: string;
  videoUrl: string | null;
}) {
  const style = heroStyle(config, mode);
  const full = config.layout === "full";
  const desktop = mode === "desktop";
  // Video trên điện thoại chỉ có ảnh bìa + nút phát; máy tính tự phát (xem trước hiện khung hình đầu kèm nhãn).
  return (
    <figure className="space-y-2">
      <div aria-hidden className={cn("relative overflow-hidden rounded-xl border border-border-strong bg-background shadow-(--shadow-card)", className)}>
        <div className="flex h-[9%] items-center gap-1 border-b border-border bg-surface px-[4%]">
          <span className="size-2 rounded-full bg-primary" />
          <span className="h-1.5 w-1/4 rounded-full bg-border-strong" />
        </div>
        <div className={cn("relative isolate flex flex-col justify-end overflow-hidden bg-hero-to text-hero-foreground", PREVIEW_HEIGHT[config.layout][config.height], full ? "" : "mx-[4%] mt-[3%] rounded-lg")}>
          {config.kind === "video" && videoUrl && (desktop || !imageUrl) ? (
            <video
              src={videoUrl}
              preload="metadata"
              muted
              playsInline
              style={style.media}
              className="absolute inset-0 -z-10 size-full object-cover"
            />
          ) : imageUrl ? (
            <CoverImage src={imageUrl} style={style.media} className="absolute inset-0 -z-10 size-full" />
          ) : (
            <div className="absolute inset-0 -z-10 bg-linear-to-br from-hero-from to-hero-to">
              <div className="paper-grid paper-grid-light absolute inset-0 [mask-image:none]" />
            </div>
          )}
          <div className={cn("absolute inset-0 -z-10", style.overlayBase)} />
          <div className={cn("absolute inset-0 -z-10", style.overlayGradient)} />
          <div className={cn("hero-text space-y-1", desktop ? "px-[5%] pb-[4%]" : "px-[7%] pb-[10%]")}>
            <p className={cn("inline-block rounded-full border border-white/40 px-1.5", desktop ? "text-[8px]" : "text-[6px]")}>{config.badge}</p>
            <p className={cn("max-w-[60%] leading-tight font-bold", desktop ? "text-sm" : "max-w-full text-[10px]")}>{schoolName}</p>
            <p className={cn("line-clamp-3 max-w-[60%]", desktop ? "text-[8px]" : "max-w-full text-[6px]")}>{config.tagline}</p>
            <div className="flex gap-1 pt-0.5">
              <span className={cn("rounded bg-hero-foreground text-hero-to [text-shadow:none]", desktop ? "px-1.5 py-0.5 text-[7px]" : "px-1 text-[5px]")}>Thông tin tuyển sinh</span>
              <span className={cn("rounded border border-white/60", desktop ? "px-1.5 py-0.5 text-[7px]" : "px-1 text-[5px]")}>Giới thiệu trường</span>
            </div>
          </div>
          {config.kind === "video" && videoUrl && (
            <span className={cn("absolute right-[3%] bottom-[3%] inline-flex items-center gap-0.5 rounded-full bg-hero-to/70 px-1.5", desktop ? "text-[7px]" : "text-[5px]")}>
              <Play className="size-2" />
              {desktop ? "Tạm dừng" : "Phát video"}
            </span>
          )}
        </div>
      </div>
      <figcaption className="text-xs text-muted">
        {label}
        {config.kind === "video" && (videoUrl ? (desktop ? " – video tự phát" : " – chỉ ảnh bìa + nút phát") : " – chưa chọn video, đang hiện ảnh")}
      </figcaption>
    </figure>
  );
}
