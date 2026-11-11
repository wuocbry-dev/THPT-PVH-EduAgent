"use client";

import { Copy, Share2 } from "lucide-react";
import { useSyncExternalStore } from "react";
import { env } from "@/shared/config/env";
import { buttonStyles, useToast } from "@/shared/ui";

const noSubscribe = () => () => undefined;
// Web Share API chỉ có trên trình duyệt hỗ trợ (chủ yếu điện thoại); khi render ở server coi như không có.
const useCanShare = () =>
  useSyncExternalStore(noSubscribe, () => typeof navigator.share === "function", () => false);

// Nút chia sẻ bằng liên kết chia sẻ thường, không nhúng script bên thứ ba:
// - Facebook: trang sharer của Facebook;
// - Zalo và ứng dụng khác: bảng chia sẻ của thiết bị (Web Share API), chỉ hiện khi trình duyệt hỗ trợ (điện thoại);
// - sao chép liên kết.
export function ShareButtons({ title, path }: { title: string; path: string }) {
  const toast = useToast();
  const url = new URL(path, env.siteUrl).toString();
  const canShare = useCanShare();

  async function copy() {
    try {
      await navigator.clipboard.writeText(url);
      toast.success("Đã sao chép liên kết bài viết");
    } catch {
      toast.error("Không sao chép được, hãy chép địa chỉ trên thanh trình duyệt");
    }
  }

  const style = buttonStyles({ variant: "secondary", size: "sm" });
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Chia sẻ bài viết" role="group">
      <span className="text-sm font-medium text-muted">Chia sẻ:</span>
      <a
        href={`https://www.facebook.com/sharer/sharer.php?u=${encodeURIComponent(url)}`}
        target="_blank"
        rel="noopener noreferrer"
        className={style}
      >
        Facebook
      </a>
      {canShare && (
        <button type="button" className={style} onClick={() => navigator.share({ title, url }).catch(() => undefined)}>
          <Share2 className="size-4" aria-hidden /> Zalo / ứng dụng khác
        </button>
      )}
      <button type="button" className={style} onClick={copy}>
        <Copy className="size-4" aria-hidden /> Sao chép liên kết
      </button>
    </div>
  );
}
