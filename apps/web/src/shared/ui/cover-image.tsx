"use client";

import { fitMode, imageRatio } from "@pvh/shared";
import { ImageOff } from "lucide-react";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import { cn, hasUtility } from "./cn";

// Ảnh bìa/ảnh đại diện có ảnh thay thế: không có ảnh, hoặc ảnh tải lỗi (vd. kho R2 đổi địa chỉ, tệp đã xoá) thì hiện
// khung giấy ô li + nhãn (tên chuyên mục, loại tài liệu…) thay vì biểu tượng ảnh vỡ của trình duyệt.
// `className` đặt tỉ lệ/kích thước khung (vd. "aspect-video w-full"); ảnh phủ kín khung (object-cover).
// Bước 50: biết `width`/`height` của ảnh và tỉ lệ khung `frame` (rộng/cao) thì chọn theo `fitMode`: ảnh lệch khung nhiều
// (ảnh dọc trong khung ngang…) hiện trọn ảnh giữa khung, hai bên là nền mờ của chính ảnh (cùng URL, không thêm request).
export function CoverImage({
  src,
  alt = "",
  label,
  className,
  loading = "lazy",
  compact = false,
  fetchPriority,
  style,
  width,
  height,
  frame,
}: {
  src?: string | null;
  alt?: string;
  // Chữ trên ảnh thay thế (vd. tên chuyên mục). Bỏ trống thì chỉ có nền ô li.
  label?: string | null;
  className?: string;
  loading?: "lazy" | "eager";
  // Khung nhỏ (ảnh thu nhỏ trong danh sách): chữ nhỏ, không icon.
  compact?: boolean;
  // Bước 49: ảnh banner trang chủ là phần tử LCP (fetchPriority="high"); `style` cho object-position theo điểm lấy nét.
  fetchPriority?: "high" | "low" | "auto";
  style?: CSSProperties;
  width?: number | null;
  height?: number | null;
  // Tỉ lệ rộng/cao của khung (vd. 16 / 9 với "aspect-video"); bỏ trống = không đổi cách hiển thị (luôn cắt phủ kín).
  frame?: number;
}) {
  const [failed, setFailed] = useState(false);
  const img = useRef<HTMLImageElement>(null);

  // Ảnh tải ngay (eager) có thể hỏng TRƯỚC khi React gắn onError lúc hydrate: kiểm tra lại một lần khi đã gắn vào trang.
  useEffect(() => {
    const el = img.current;
    if (el && el.complete && el.naturalWidth === 0) setFailed(true);
  }, [src]);

  if (src && !failed && frame && fitMode(imageRatio(width, height), frame) === "contain") {
    return (
      <span className={cn("relative block overflow-hidden bg-primary-soft", className)}>
        {/* Nền mờ: chính ảnh đó phóng to và làm mờ (trang trí, ẩn với trình đọc màn hình). */}
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src} alt="" aria-hidden loading={loading} className="absolute inset-0 size-full scale-125 object-cover opacity-80 blur-xl" />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          ref={img}
          src={src}
          alt={alt}
          loading={loading}
          fetchPriority={fetchPriority}
          width={width ?? undefined}
          height={height ?? undefined}
          onError={() => setFailed(true)}
          className="relative size-full object-contain"
        />
      </span>
    );
  }

  if (src && !failed) {
    return (
      // Ảnh từ API/R2 khác nguồn gốc; không dùng next/image để khỏi phải khai báo remotePatterns.
      // eslint-disable-next-line @next/next/no-img-element
      <img
        ref={img}
        src={src}
        alt={alt}
        loading={loading}
        fetchPriority={fetchPriority}
        style={style}
        width={width ?? undefined}
        height={height ?? undefined}
        onError={() => setFailed(true)}
        className={cn("bg-primary-soft object-cover", className)}
      />
    );
  }

  return (
    <span
      role={alt ? "img" : undefined}
      aria-label={alt || undefined}
      aria-hidden={alt ? undefined : true}
      className={cn(
        "relative flex items-center justify-center overflow-hidden bg-primary-soft text-navy",
        // Ảnh giữ tỉ lệ gốc (không đặt aspect/h): khung thay thế mượn tỉ lệ 16:9 để không xẹp.
        !hasUtility(className, "aspect-", "h-", "size-") && "aspect-video",
        className,
      )}
    >
      <span aria-hidden className="paper-grid absolute inset-0 [mask-image:none]" />
      <span className="relative flex flex-col items-center gap-1.5 px-3 text-center">
        {!compact && failed && <ImageOff className="size-5 text-muted" aria-hidden />}
        {label && <span className={cn("font-semibold text-balance", compact ? "line-clamp-2 text-[0.6875rem] leading-tight" : "text-sm")}>{label}</span>}
      </span>
    </span>
  );
}
