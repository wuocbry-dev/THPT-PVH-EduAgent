import { CalendarDays, ChevronRight, GraduationCap, Library, MapPin, MessageSquareText } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { getPublicPosts, LatestPosts } from "@/features/posts";
import { mediaSrc } from "@/shared/lib/media-url";
import { CoverImage, Skeleton } from "@/shared/ui";
import { getSiteSettings } from "../api/get-site-settings";
import { CATEGORY_ANNOUNCEMENTS, CATEGORY_NEWS, DEFAULT_ADDRESS, SCHOOL_NAME } from "../lib/school-info";

const QUICK_LINKS = [
  { href: "/tuyen-sinh", label: "Tuyển sinh lớp 10", text: "Chỉ tiêu, điểm chuẩn và hồ sơ", Icon: GraduationCap },
  { href: "/lich-su-kien", label: "Lịch sự kiện", text: "Hoạt động sắp tới của trường", Icon: CalendarDays },
  { href: "/thu-vien", label: "Thư viện số", text: "Sách, sách nói, bài giảng", Icon: Library },
  { href: "/lien-he", label: "Liên hệ", text: "Gửi câu hỏi cho nhà trường", Icon: MessageSquareText },
];

// Ảnh hero: ảnh banner chọn ở trang Cấu hình (site.hero_media_id, API trả URL đã kiểm tra) → ảnh đại diện của tin mới
// nhất → ảnh thay thế giấy ô li. Không có ảnh nào nằm trong apps/web/public.
async function HeroImage() {
  const settings = await getSiteSettings();
  let src = settings["site.hero_image_url"] ?? null;
  if (!src) {
    const latest = await getPublicPosts({ category: CATEGORY_NEWS, page: 1, pageSize: 6 });
    src = latest?.items.find((p) => p.thumbnailUrl)?.thumbnailUrl ?? null;
  }
  return (
    <CoverImage
      src={src ? mediaSrc(src) : null}
      alt={src ? `Hình ảnh ${SCHOOL_NAME}` : ""}
      label={SCHOOL_NAME}
      loading="eager"
      className="aspect-[4/3] w-full rounded-xl border border-white/15 shadow-(--shadow-overlay)"
    />
  );
}

async function HeroAddress() {
  const settings = await getSiteSettings();
  return <>{settings["school.address"] ?? DEFAULT_ADDRESS}</>;
}

function HomeSection({ title, href, linkLabel, children }: { title: string; href: string; linkLabel: string; children: ReactNode }) {
  return (
    <section className="space-y-5">
      <div className="flex items-end justify-between gap-4 border-b border-border pb-3">
        <h2 className="text-2xl font-bold tracking-tight text-navy">{title}</h2>
        <Link
          href={href}
          className="inline-flex h-10 items-center gap-1 rounded-xl px-2 text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          {linkLabel}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      </div>
      {children}
    </section>
  );
}

// F01 – Trang chủ: hero (tên trường, địa chỉ, ảnh), lối tắt, tin nổi bật, thông báo mới.
export function HomePage() {
  return (
    <div className="space-y-14">
      <section className="enter relative -mx-4 -mt-8 overflow-hidden bg-linear-to-br from-hero-from to-hero-to text-hero-foreground sm:mx-0 sm:mt-0 sm:rounded-2xl">
        <div aria-hidden className="paper-grid paper-grid-light absolute inset-0 [mask-image:none]" />
        <div className="relative grid gap-8 px-5 py-10 sm:px-10 sm:py-12 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-center lg:gap-12 lg:px-12 lg:py-14">
          <div className="space-y-5">
            <p className="inline-flex items-center rounded-full border border-white/25 px-3 py-1 text-sm">Năm học đầu tiên 2026–2027</p>
            <h1 className="text-4xl leading-tight font-bold tracking-tight text-balance sm:text-5xl">{SCHOOL_NAME}</h1>
            <p className="flex gap-2">
              <MapPin className="mt-1 size-4 shrink-0" aria-hidden />
              <Suspense fallback={DEFAULT_ADDRESS}>
                <HeroAddress />
              </Suspense>
            </p>
            <p className="max-w-xl text-lg opacity-95">
              Năm đặt nền móng: ổn định chuyên môn, xây dựng nền nếp và văn hóa trường học, từng bước phát triển giáo dục STEM,
              môi trường tiếng Anh và tiếp cận công nghệ.
            </p>
            <div className="flex flex-wrap gap-3 pt-1">
              <Link
                href="/tuyen-sinh"
                className="inline-flex h-11 items-center rounded-xl bg-hero-foreground px-5 text-sm font-semibold text-hero-to transition-transform duration-150 hover:-translate-y-px active:translate-y-px focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-hero-to focus-visible:outline-none"
              >
                Thông tin tuyển sinh
              </Link>
              <Link
                href="/gioi-thieu"
                className="inline-flex h-11 items-center rounded-xl border border-white/50 px-5 text-sm font-semibold transition-colors duration-150 hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:outline-none"
              >
                Giới thiệu trường
              </Link>
            </div>
          </div>
          <div className="enter-late">
            <Suspense fallback={<CoverImage label={SCHOOL_NAME} className="aspect-[4/3] w-full rounded-xl border border-white/15" />}>
              <HeroImage />
            </Suspense>
          </div>
        </div>
      </section>

      <nav aria-label="Lối tắt" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {QUICK_LINKS.map(({ href, label, text, Icon }) => (
          <Link
            key={href}
            href={href}
            className="group flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-(--shadow-card) transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
          >
            <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
              <Icon className="size-5" aria-hidden />
            </span>
            <span className="min-w-0">
              <span className="block font-semibold text-navy">{label}</span>
              <span className="block text-sm text-muted">{text}</span>
            </span>
          </Link>
        ))}
      </nav>

      <HomeSection title="Tin nổi bật" href="/tin-tuc" linkLabel="Xem tất cả tin">
        <Suspense fallback={<Skeleton variant="tiles" lines={3} label="Đang tải tin…" />}>
          <LatestPosts category={CATEGORY_NEWS} count={3} variant="cards" />
        </Suspense>
      </HomeSection>

      <HomeSection title="Thông báo mới" href="/thong-bao" linkLabel="Xem tất cả thông báo">
        <Suspense fallback={<Skeleton lines={5} label="Đang tải thông báo…" />}>
          <LatestPosts category={CATEGORY_ANNOUNCEMENTS} count={5} variant="list" />
        </Suspense>
      </HomeSection>
    </div>
  );
}
