import { MOSAIC_MAX, type HomeSection as HomeSectionKey } from "@pvh/shared";
import {
  BookOpenText,
  CalendarDays,
  ChevronRight,
  GraduationCap,
  Headphones,
  Library,
  ListChecks,
  MapPin,
  MessageCircleQuestion,
  School,
  Users,
  type LucideIcon,
} from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { PhotoGallery } from "@/features/gallery";
import { getPublicPosts, LatestPosts } from "@/features/posts";
import { formatDate, formatTime } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { cn, CoverImage, Skeleton } from "@/shared/ui";
import { getHomeEvents, getHomeGallery, getHomeLibrary, getHomeStats, getHomeVideos } from "../../api/home-data";
import { CATEGORY_ANNOUNCEMENTS, CATEGORY_NEWS } from "../../lib/school-info";
import { Reveal } from "./reveal";
import { VideoCards } from "./video-cards";

const linkClass =
  "inline-flex h-10 items-center gap-1 rounded-xl px-2 text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

// Bước 50 – một thang khoảng cách cho mọi khối: giữa các khối `space-y-14` (home-page), tiêu đề → nội dung `space-y-5`,
// giữa các thẻ `gap-4`. Thẻ cùng hàng cao bằng nhau (`h-full`), mép trái/phải thẳng với container.
const CARD_GAP = "gap-4";
const BLOCK_SPACE = "space-y-5";

// Tiêu đề khối + liên kết "Xem tất cả" (một đường kẻ dưới, theo hệ thiết kế). Dùng chung cho mọi khối có tiêu đề.
function BlockHeading({ title, href, linkLabel, description }: { title: string; href?: string; linkLabel?: string; description?: string }) {
  return (
    <div className="flex items-end justify-between gap-4 border-b border-border pb-3">
      <div className="space-y-1">
        <h2 className="text-2xl font-bold tracking-tight text-navy">{title}</h2>
        {description && <p className="text-sm text-muted">{description}</p>}
      </div>
      {href && linkLabel && (
        <Link href={href} className={linkClass}>
          {linkLabel}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}
    </div>
  );
}

function Block({ title, href, linkLabel, description, children }: { title: string; href?: string; linkLabel?: string; description?: string; children: ReactNode }) {
  return (
    <Reveal>
      <section className={BLOCK_SPACE}>
        <BlockHeading title={title} href={href} linkLabel={linkLabel} description={description} />
        {children}
      </section>
    </Reveal>
  );
}

// Số cột theo số ô đang hiện (ô bằng 0 bị ẩn): không để cột trống ở cuối hàng. Viết nguyên văn để Tailwind quét được.
const STATS_COLUMNS: Record<number, string> = {
  1: "grid-cols-1",
  2: "grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-3",
  4: "grid-cols-2 lg:grid-cols-4",
};

// ───────────── Số liệu ─────────────
async function StatsBlock() {
  const stats = await getHomeStats();
  if (!stats) return null;
  const items: { value: number; label: string; Icon: LucideIcon }[] = [
    { value: stats.students, label: "học sinh đang học", Icon: Users },
    { value: stats.classes, label: "lớp học", Icon: School },
    { value: stats.libraryItems, label: "tài liệu số", Icon: Library },
    { value: stats.upcomingEvents, label: "sự kiện sắp tới", Icon: CalendarDays },
  ].filter((i) => i.value > 0);
  if (items.length === 0) return null;
  return (
    <Reveal>
      <section aria-label="Số liệu của trường">
        <ul className={cn("grid", CARD_GAP, STATS_COLUMNS[items.length])}>
          {items.map(({ value, label, Icon }) => (
            <li key={label} className="flex items-center gap-4 rounded-2xl border border-border bg-surface p-4 shadow-(--shadow-card)">
              <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-primary-soft text-primary">
                <Icon className="size-5" aria-hidden />
              </span>
              <span className="min-w-0">
                <span className="block text-2xl font-bold text-navy tabular-nums">{value.toLocaleString("vi-VN")}</span>
                <span className="block text-sm text-muted">{label}</span>
              </span>
            </li>
          ))}
        </ul>
      </section>
    </Reveal>
  );
}

// ───────────── Tin nổi bật ─────────────
async function NewsBlock() {
  const posts = await getPublicPosts({ category: CATEGORY_NEWS, page: 1, pageSize: 5 });
  if (!posts || posts.items.length === 0) return null;
  return (
    <Block title="Tin nổi bật" href="/tin-tuc" linkLabel="Xem tất cả tin">
      <LatestPosts category={CATEGORY_NEWS} count={5} variant="magazine" />
    </Block>
  );
}

// ───────────── Góc học tập trực tuyến ─────────────
const LEARNING: { href: string; title: string; text: string; note?: string; Icon: LucideIcon }[] = [
  { href: "/thu-vien", title: "Thư viện số", text: "Sách, tài liệu, bài giảng đọc ngay trên web.", Icon: BookOpenText },
  {
    href: "/dang-nhap?next=%2Fhoc-sinh%2Ftrac-nghiem",
    title: "Trắc nghiệm ôn tập",
    text: "Bài ôn tập theo môn, chấm điểm ngay.",
    note: "Dành cho học sinh – đăng nhập để dùng",
    Icon: ListChecks,
  },
  {
    href: "/dang-nhap?next=%2Fhoc-sinh%2Fhoi-bai",
    title: "Hỏi bài",
    text: "Trợ lý gợi ý cách làm theo tài liệu của trường.",
    note: "Dành cho học sinh – đăng nhập để dùng",
    Icon: MessageCircleQuestion,
  },
  { href: "/thu-vien?kind=AUDIO", title: "Sách nói", text: "Nghe sách mọi lúc, mọi nơi.", Icon: Headphones },
];

async function NewBooks() {
  const library = await getHomeLibrary();
  const books = (library?.newest ?? []).slice(0, 6);
  if (books.length === 0) return null;
  return (
    <div className="space-y-3">
      <h3 className="font-semibold text-navy">Sách mới trong thư viện</h3>
      <ul className={cn("grid grid-cols-3 sm:grid-cols-6", CARD_GAP)}>
        {books.map((b) => (
          <li key={b.id}>
            <Link href={`/thu-vien/tai-lieu/${b.slug}`} className="group block space-y-1.5 rounded-xl focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
              <span className="block overflow-hidden rounded-xl border border-border shadow-(--shadow-card)">
                <CoverImage
                  src={b.coverUrl ? mediaSrc(b.coverUrl) : null}
                  alt=""
                  label={b.title}
                  compact
                  className="aspect-[3/4] w-full transition-transform duration-200 group-hover:scale-[1.03] motion-reduce:transform-none"
                />
              </span>
              <span className="line-clamp-2 text-sm font-medium text-foreground">{b.title}</span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

function LearningBlock() {
  return (
    <Block title="Góc học tập trực tuyến" description="Học liệu của trường, mở được trên điện thoại và máy tính.">
      <ul className={cn("grid sm:grid-cols-2 lg:grid-cols-4", CARD_GAP)}>
        {LEARNING.map(({ href, title, text, note, Icon }) => (
          <li key={title} className="h-full">
            <Link
              href={href}
              className="group flex h-full flex-col gap-3 rounded-2xl border border-border bg-surface p-5 shadow-(--shadow-card) transition-[transform,border-color,box-shadow] duration-200 hover:-translate-y-0.5 hover:border-primary-soft-border hover:shadow-(--shadow-raised) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none motion-reduce:transform-none"
            >
              <span className="grid size-12 place-items-center rounded-xl bg-primary-soft text-primary">
                <Icon className="size-6" aria-hidden />
              </span>
              <span className="text-lg font-semibold text-navy">{title}</span>
              <span className="text-sm text-muted">{text}</span>
              {note && <span className="mt-auto text-xs font-medium text-primary">{note}</span>}
            </Link>
          </li>
        ))}
      </ul>
      <Suspense fallback={null}>
        <NewBooks />
      </Suspense>
    </Block>
  );
}

// ───────────── Khoảnh khắc ở trường ─────────────
// Bước 50: tối đa MOSAIC_MAX ảnh theo khuôn `mosaicTemplate` (lấp kín, không ô trống); thêm nữa thì "Xem thư viện ảnh".
const MOMENTS_MIN = 3;
async function MomentsBlock() {
  const items = (await getHomeGallery())?.filter((i) => i.kind === "IMAGE").slice(0, MOSAIC_MAX) ?? [];
  if (items.length < MOMENTS_MIN) return null;
  return (
    <Block title="Khoảnh khắc ở trường" href="/thu-vien/anh" linkLabel="Xem thư viện ảnh">
      <PhotoGallery items={items} layout="mosaic" />
    </Block>
  );
}

// ───────────── Video hoạt động ─────────────
async function VideosBlock() {
  const videos = await getHomeVideos();
  if (!videos || videos.length === 0) return null;
  return (
    <Block title="Video hoạt động" description="Bấm để xem; video chỉ tải khi bạn mở.">
      <VideoCards videos={videos} />
    </Block>
  );
}

// ───────────── Thông báo và sự kiện ─────────────
async function NoticesBlock() {
  const [notices, events] = await Promise.all([
    getPublicPosts({ category: CATEGORY_ANNOUNCEMENTS, page: 1, pageSize: 5 }),
    getHomeEvents(),
  ]);
  const hasNotices = !!notices && notices.items.length > 0;
  const upcoming = (events ?? []).slice(0, 4);
  if (!hasNotices && upcoming.length === 0) return null;
  return (
    <Reveal>
      <div className={hasNotices && upcoming.length > 0 ? "grid gap-10 lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]" : ""}>
        {hasNotices && (
          <section className={BLOCK_SPACE}>
            <BlockHeading title="Thông báo mới" href="/thong-bao" linkLabel="Xem tất cả" />
            <LatestPosts category={CATEGORY_ANNOUNCEMENTS} count={5} variant="list" />
          </section>
        )}
        {upcoming.length > 0 && (
          <section className={BLOCK_SPACE}>
            <BlockHeading title="Sự kiện sắp tới" href="/lich-su-kien" linkLabel="Xem lịch" />
            <ul className="space-y-4">
              {upcoming.map((e) => {
                const [day, month] = formatDate(e.startAt).split("/");
                return (
                  <li key={e.id} className="flex gap-4 rounded-2xl border border-border bg-surface p-3 shadow-(--shadow-card)">
                    <span className="grid w-16 shrink-0 place-items-center rounded-xl bg-primary-soft py-2 text-primary">
                      <span className="text-2xl leading-none font-bold tabular-nums">{day}</span>
                      <span className="text-xs font-medium">Tháng {Number(month)}</span>
                    </span>
                    <span className="min-w-0 space-y-1 py-1">
                      <span className="block font-semibold text-navy">{e.title}</span>
                      <span className="flex flex-wrap gap-x-3 text-sm text-muted">
                        <time dateTime={e.startAt}>{formatTime(e.startAt)}</time>
                        {e.location && (
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="size-3.5" aria-hidden />
                            {e.location}
                          </span>
                        )}
                      </span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
      </div>
    </Reveal>
  );
}

// ───────────── Tuyển sinh ─────────────
function AdmissionBlock() {
  return (
    <Reveal>
      <section className="relative overflow-hidden rounded-2xl bg-linear-to-br from-hero-from to-hero-to px-6 py-10 text-hero-foreground sm:px-10">
        <div aria-hidden className="paper-grid paper-grid-light absolute inset-0 [mask-image:none]" />
        <div className="relative flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-4">
            <GraduationCap className="mt-1 size-8 shrink-0" aria-hidden />
            <div className="space-y-1">
              <h2 className="text-2xl font-bold">Tuyển sinh lớp 10</h2>
              <p className="opacity-95">Chỉ tiêu, điểm chuẩn, hồ sơ và lịch nhập học của trường.</p>
            </div>
          </div>
          <Link
            href="/tuyen-sinh"
            className="inline-flex h-11 shrink-0 items-center justify-center rounded-xl bg-hero-foreground px-5 text-sm font-semibold text-hero-to focus-visible:ring-2 focus-visible:ring-hero-foreground focus-visible:ring-offset-2 focus-visible:ring-offset-hero-to focus-visible:outline-none"
          >
            Xem thông tin tuyển sinh
          </Link>
        </div>
      </section>
    </Reveal>
  );
}

// Khối theo khoá (thứ tự hiện = thứ tự HOME_SECTIONS). Khối đọc dữ liệu đặt trong <Suspense> riêng; thiếu dữ liệu thì trả null.
export const HOME_BLOCKS: Record<HomeSectionKey, () => ReactNode> = {
  stats: () => (
    <Suspense fallback={null}>
      <StatsBlock />
    </Suspense>
  ),
  news: () => (
    <Suspense fallback={<Skeleton variant="tiles" lines={3} label="Đang tải tin…" />}>
      <NewsBlock />
    </Suspense>
  ),
  learning: () => <LearningBlock />,
  moments: () => (
    <Suspense fallback={null}>
      <MomentsBlock />
    </Suspense>
  ),
  videos: () => (
    <Suspense fallback={null}>
      <VideosBlock />
    </Suspense>
  ),
  notices: () => (
    <Suspense fallback={<Skeleton lines={5} label="Đang tải thông báo…" />}>
      <NoticesBlock />
    </Suspense>
  ),
  admission: () => <AdmissionBlock />,
};
