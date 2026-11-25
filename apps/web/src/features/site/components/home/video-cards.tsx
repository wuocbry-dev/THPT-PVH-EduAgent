"use client";

import type { PublicVideoDto } from "@pvh/shared";
import { ExternalLink, Play } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { mediaSrc } from "@/shared/lib/media-url";
import { buttonStyles, Dialog } from "@/shared/ui";

const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

// Video hoạt động (bước 49): thẻ là khối navy ô li + tiêu đề bài (không ảnh thu nhỏ của YouTube vì đó là ảnh trên mạng).
// Bấm thì mới tải: video trong kho phát bằng <video controls>; YouTube nhúng youtube-nocookie (cùng thuộc tính iframe với
// renderRichHtml). Đóng hộp thoại thì phần phát bị gỡ khỏi trang nên dừng phát.
export function VideoCards({ videos }: { videos: PublicVideoDto[] }) {
  const [open, setOpen] = useState<PublicVideoDto | null>(null);
  return (
    <>
      <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {videos.map((v) => (
          <li key={v.kind === "FILE" ? v.url : v.youtubeId}>
            <button
              type="button"
              onClick={() => setOpen(v)}
              className="group relative block aspect-video w-full overflow-hidden rounded-2xl bg-linear-to-br from-hero-from to-hero-to text-left text-hero-foreground shadow-(--shadow-card) transition-shadow duration-200 hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <span aria-hidden className="paper-grid paper-grid-light absolute inset-0 [mask-image:none]" />
              <span className="absolute inset-0 grid place-items-center">
                <span className="grid size-14 place-items-center rounded-full bg-hero-foreground text-hero-to transition-transform duration-200 group-hover:scale-110 motion-reduce:transform-none">
                  <Play className="ml-0.5 size-6" aria-hidden />
                </span>
              </span>
              <span className="absolute inset-x-0 bottom-0 bg-hero-to/80 px-3 py-2 text-sm font-medium">
                <span className="sr-only">Xem video: </span>
                <span className="line-clamp-2">{v.postTitle}</span>
                <span className="mt-0.5 block text-xs opacity-90">{v.kind === "YOUTUBE" ? "YouTube" : "Video của trường"}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>

      <Dialog
        open={open !== null}
        onClose={() => setOpen(null)}
        size="lg"
        title={open ? open.postTitle : "Video"}
        footer={
          open && (
            <Link href={`/tin-tuc/${open.postSlug}`} className={buttonStyles({ variant: "secondary" })}>
              <ExternalLink className="size-4" aria-hidden />
              Mở bài viết
            </Link>
          )
        }
      >
        {open?.kind === "FILE" && (
          <video key={open.url} src={mediaSrc(open.url)} controls autoPlay playsInline className="aspect-video w-full rounded-xl bg-black" />
        )}
        {open?.kind === "YOUTUBE" && (
          <div className="aspect-video w-full overflow-hidden rounded-xl bg-black">
            <iframe
              key={open.youtubeId}
              src={`${YOUTUBE_EMBED_ORIGIN}/embed/${open.youtubeId}`}
              title={`Video YouTube: ${open.postTitle}`}
              sandbox="allow-scripts allow-same-origin allow-presentation allow-popups"
              allow="encrypted-media; picture-in-picture; fullscreen"
              referrerPolicy="strict-origin-when-cross-origin"
              allowFullScreen
              className="size-full"
            />
          </div>
        )}
      </Dialog>
    </>
  );
}
