import { heroConfigOf, type PublicSettingsDto } from "@pvh/shared";
import { MapPin } from "lucide-react";
import Link from "next/link";
import { getPublicPosts } from "@/features/posts";
import { mediaSrc } from "@/shared/lib/media-url";
import { cn, CoverImage } from "@/shared/ui";
import { CATEGORY_NEWS, DEFAULT_ADDRESS, SCHOOL_NAME } from "../../lib/school-info";
import { heroStyle } from "@/shared/lib/hero-style";
import { HeroVideo } from "./hero-video";

// Ảnh banner/ảnh bìa video: ảnh chọn ở Cấu hình (API đã kiểm còn trong bài đã đăng) → ảnh đại diện tin mới nhất → không ảnh
// (khối navy ô li). Không có ảnh nào nằm trong apps/web/public, không ảnh trên mạng.
async function heroImage(settings: PublicSettingsDto): Promise<string | null> {
  const chosen = settings["site.hero_image_url"];
  if (chosen) return chosen;
  const latest = await getPublicPosts({ category: CATEGORY_NEWS, page: 1, pageSize: 6 });
  return latest?.items.find((p) => p.thumbnailUrl)?.thumbnailUrl ?? null;
}

// Banner trang chủ (bước 49): tràn màn hình (sát header, hết hai mép, không cuộn ngang nhờ .full-bleed) hoặc bằng bố cục;
// chữ đè lên ảnh/video, lớp phủ navy đậm dần về phía chữ để chữ luôn đạt ≥ 4,5:1.
export async function HomeHero({ settings }: { settings: PublicSettingsDto }) {
  const config = heroConfigOf(settings);
  const style = heroStyle(config);
  const image = await heroImage(settings);
  const videoUrl = config.kind === "video" ? (settings["site.hero_video_url"] ?? null) : null;
  const position = { objectPosition: style.objectPosition };

  return (
    <section
      aria-label="Giới thiệu trường"
      className={cn("enter relative isolate flex flex-col justify-end overflow-hidden bg-hero-to text-hero-foreground", style.frame, style.height)}
    >
      {image ? (
        <CoverImage
          src={mediaSrc(image)}
          alt={`Hình ảnh ${SCHOOL_NAME}`}
          label={SCHOOL_NAME}
          loading="eager"
          fetchPriority="high"
          style={position}
          className="absolute inset-0 -z-10 size-full"
        />
      ) : (
        <div aria-hidden className="absolute inset-0 -z-10 bg-linear-to-br from-hero-from to-hero-to">
          <div className="paper-grid paper-grid-light absolute inset-0 [mask-image:none]" />
        </div>
      )}
      {videoUrl && <HeroVideo src={mediaSrc(videoUrl)} postSlug={settings["site.hero_video_post"] ?? null} style={position} />}
      <div aria-hidden className={cn("pointer-events-none absolute inset-0 -z-10", style.overlayBase)} />
      <div aria-hidden className={cn("pointer-events-none absolute inset-0 -z-10", style.overlayGradient)} />

      <div className={cn("pt-16 pb-20 sm:pb-16", style.inner)}>
        <div className="max-w-xl space-y-5">
          <p className="inline-flex items-center rounded-full border border-white/40 bg-hero-to/40 px-3 py-1 text-sm">{config.badge}</p>
          <h1 className="text-4xl leading-tight font-bold tracking-tight text-balance sm:text-5xl">{SCHOOL_NAME}</h1>
          <p className="flex gap-2">
            <MapPin className="mt-1 size-4 shrink-0" aria-hidden />
            {settings["school.address"] ?? DEFAULT_ADDRESS}
          </p>
          <p className="text-lg">{config.tagline}</p>
          <div className="flex flex-wrap gap-3 pt-1">
            <Link
              href="/tuyen-sinh"
              className="inline-flex h-11 items-center rounded-xl bg-hero-foreground px-5 text-sm font-semibold text-hero-to transition-transform duration-150 hover:-translate-y-px active:translate-y-px focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-hero-to focus-visible:outline-none"
            >
              Thông tin tuyển sinh
            </Link>
            <Link
              href="/gioi-thieu"
              className="inline-flex h-11 items-center rounded-xl border border-white/60 bg-hero-to/30 px-5 text-sm font-semibold transition-colors duration-150 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:outline-none"
            >
              Giới thiệu trường
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

// Chỗ giữ banner khi đang tải cấu hình (cùng khung để không giật bố cục).
export function HomeHeroFallback() {
  return (
    <div aria-hidden className="full-bleed -mt-8 min-h-[26rem] bg-linear-to-br from-hero-from to-hero-to md:min-h-[75svh]">
      <div className="paper-grid paper-grid-light h-full min-h-[inherit] [mask-image:none]" />
    </div>
  );
}
