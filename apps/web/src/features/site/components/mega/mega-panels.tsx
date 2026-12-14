import { PUBLIC_GRADE_LEVELS, gradeOpeningNote, type PublicGradeDto } from "@pvh/shared";
import { ArrowRight, Headphones, Images, ListChecks, MapPin, MessageCircleQuestion, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { getAdmission } from "@/features/admission";
import { getPublicCategories, getPublicPosts } from "@/features/posts";
import { formatDate, formatTime } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { cn, CoverImage, Skeleton } from "@/shared/ui";
import { getPublicGrades } from "../../api/grades";
import { getHomeEvents, getHomeLibrary } from "../../api/home-data";
import { getSiteSettings } from "../../api/get-site-settings";
import { contactOf } from "../../lib/contact";
import {
  ABOUT_SECTIONS,
  ADMISSION_PROFILE_ID,
  CATEGORY_ADMISSION,
  CATEGORY_ANNOUNCEMENTS,
  CATEGORY_NEWS,
  SCHOOL_FACTS,
  STUDENT_LOGIN,
  STUDENT_LOGIN_NOTE,
} from "../../lib/school-info";
import { EventDateTile } from "../event-date";
import { ACCOUNT_LINKS, PUBLIC_NAV, type PublicNavId, type PublicNavItem } from "../public-nav";

// Bước 57 – nội dung các hộp thả xuống của menu công khai (Server Component, đọc dữ liệu qua hàm `use cache` có sẵn).
// Mỗi hộp: cột trái tĩnh (icon, tên, mô tả, "Xem tất cả") + phần phải là dữ liệu trong <Suspense> riêng. Hàm đọc không
// throw: API lỗi hoặc không có dữ liệu thì phần phải chỉ còn một câu ngắn, header không hỏng. Mỗi hộp chỉ lấy đủ số mục
// đã chốt (3 tin, 5 thông báo, 4 sự kiện, 3 tài liệu, 8 chip lớp). Không dùng giấy ô li trong hộp.

const NEWS_COUNT = 3;
const NOTICE_COUNT = 5;
const EVENT_COUNT = 4;
const BOOK_COUNT = 3;
const CLASS_CHIPS = 8;
const ADMISSION_POSTS = 3;

const headingClass = "text-xs font-semibold tracking-wide text-muted uppercase";
const rowLink =
  "block rounded-xl px-2 py-1.5 transition-colors duration-150 hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";
const textLink = "inline-flex items-center gap-1 rounded-lg text-sm font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none";

function Empty({ children }: { children: ReactNode }) {
  return <p className="py-2 text-sm text-muted">{children}</p>;
}
const UNAVAILABLE = "Chưa tải được dữ liệu. Bấm “Xem tất cả” để mở trang.";

function Heading({ children }: { children: ReactNode }) {
  return <h3 className={headingClass}>{children}</h3>;
}

// Khung một hộp: cột trái (mô tả mục) + phần phải (dữ liệu, chờ thì hiện khung đang tải).
function PanelLayout({ item, more, children }: { item: PublicNavItem; more: string; children: ReactNode }) {
  const { Icon } = item;
  return (
    <div className="grid gap-8 py-6 xl:grid-cols-[15rem_minmax(0,1fr)]">
      <div className="space-y-3 border-border xl:border-r xl:pr-8">
        <span className="grid size-10 place-items-center rounded-xl bg-primary-soft text-primary">
          <Icon className="size-5" aria-hidden />
        </span>
        <div className="space-y-1">
          <p className="text-lg font-semibold text-navy">{item.label}</p>
          <p className="text-sm text-muted">{item.description}</p>
        </div>
        <Link href={item.href} className={textLink}>
          {more}
          <ArrowRight className="size-4" aria-hidden />
        </Link>
      </div>
      <div className="min-w-0">
        <Suspense fallback={<Skeleton lines={4} label={`Đang tải ${item.label.toLowerCase()}…`} />}>{children}</Suspense>
      </div>
    </div>
  );
}

// ───────────── Giới thiệu (tĩnh) ─────────────
const QUICK_FACTS = ["Năm học đầu tiên", "Chỉ tiêu lớp 10", "Điểm chuẩn", "Hiệu trưởng"];

function AboutPanel() {
  const facts = QUICK_FACTS.map((prefix) => SCHOOL_FACTS.find((f) => f.label.startsWith(prefix))).filter((f) => !!f);
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="space-y-2">
        <Heading>Trong trang giới thiệu</Heading>
        <ul className="grid gap-1 sm:grid-cols-2">
          {Object.values(ABOUT_SECTIONS).map((s) => (
            <li key={s.id}>
              <Link href={`/gioi-thieu#${s.id}`} className={cn(rowLink, "text-sm font-medium text-foreground")}>
                {s.label}
              </Link>
            </li>
          ))}
        </ul>
      </div>
      <div className="space-y-2 rounded-2xl border border-border bg-surface-muted p-4">
        <Heading>Thông tin nhanh</Heading>
        <dl className="grid gap-x-4 gap-y-2 text-sm sm:grid-cols-[9rem_1fr]">
          {facts.map((f) => (
            <div key={f.label} className="contents">
              <dt className="text-muted">{f.label}</dt>
              {/* Bỏ phần chú thích trong ngoặc cho gọn (trang Giới thiệu có đủ). */}
              <dd className="font-medium text-foreground">{f.value.replace(/\s*\(.*\)\s*$/, "")}</dd>
            </div>
          ))}
        </dl>
      </div>
    </div>
  );
}

// ───────────── Khối lớp ─────────────
function GradeColumn({ grade, note }: { grade: PublicGradeDto; note: string | null }) {
  const shown = grade.classes.slice(0, CLASS_CHIPS);
  const rest = grade.classes.length - shown.length;
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-border p-4">
      <div className="space-y-0.5">
        <p className="font-semibold text-navy">Khối {grade.level}</p>
        <p className="text-sm text-muted tabular-nums">
          {grade.classCount > 0 ? `${grade.classCount} lớp · ${grade.studentCount} học sinh` : note}
        </p>
      </div>
      {shown.length > 0 && (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Các lớp khối ${grade.level}`}>
          {shown.map((c) => (
            <li key={c.name} className="rounded-full bg-primary-soft px-2.5 py-0.5 text-xs font-medium text-primary">
              {c.name}
            </li>
          ))}
          {rest > 0 && <li className="rounded-full bg-surface-muted px-2.5 py-0.5 text-xs font-medium text-muted">+{rest} lớp</li>}
        </ul>
      )}
      <Link href={`/khoi-lop/${grade.level}`} className={cn(textLink, "mt-auto")}>
        Xem khối {grade.level}
        <ArrowRight className="size-4" aria-hidden />
      </Link>
    </div>
  );
}

async function GradesPanel() {
  const data = await getPublicGrades();
  if (!data) return <Empty>{UNAVAILABLE}</Empty>;
  const levels = data.grades.filter((g) => g.classCount > 0).map((g) => g.level);
  return (
    <div className="space-y-3">
      {data.schoolYear && <p className="text-sm text-muted">Năm học {data.schoolYear}</p>}
      <div className="grid gap-4 md:grid-cols-3">
        {PUBLIC_GRADE_LEVELS.map((level) => {
          const grade = data.grades.find((g) => g.level === level) ?? { level, classCount: 0, studentCount: 0, classes: [], subjects: [], libraryCount: 0 };
          return <GradeColumn key={level} grade={grade} note={gradeOpeningNote(level, data.schoolYear, levels)} />;
        })}
      </div>
    </div>
  );
}

// ───────────── Tin tức ─────────────
async function NewsPanel() {
  const [posts, categories] = await Promise.all([getPublicPosts({ category: CATEGORY_NEWS, page: 1, pageSize: NEWS_COUNT }), getPublicCategories()]);
  const roots = categories.filter((c) => !c.parentId);
  return (
    <div className="space-y-5">
      {!posts ? (
        <Empty>{UNAVAILABLE}</Empty>
      ) : posts.items.length === 0 ? (
        <Empty>Chưa có tin nào.</Empty>
      ) : (
        <ul className="grid gap-4 md:grid-cols-3">
          {posts.items.slice(0, NEWS_COUNT).map((p) => (
            <li key={p.id}>
              <Link href={`/tin-tuc/${p.slug}`} className="group block space-y-2 rounded-2xl focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
                <span className="block overflow-hidden rounded-xl border border-border">
                  <CoverImage
                    src={p.thumbnailUrl ? mediaSrc(p.thumbnailUrl) : null}
                    width={p.thumbnailWidth}
                    height={p.thumbnailHeight}
                    frame={16 / 9}
                    label={p.categoryName}
                    compact
                    className="aspect-video w-full"
                  />
                </span>
                <span className="block text-xs text-muted">
                  <time dateTime={p.publishedAt}>{formatDate(p.publishedAt)}</time>
                  {p.categoryName && ` · ${p.categoryName}`}
                </span>
                <span className="line-clamp-2 font-semibold text-navy group-hover:text-primary">{p.title}</span>
                <span className="line-clamp-2 text-sm text-muted">{p.excerpt}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {roots.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
          <span className="text-sm text-muted">Chuyên mục:</span>
          {roots.map((c) => (
            <Link
              key={c.id}
              href={`/tin-tuc?category=${encodeURIComponent(c.slug)}`}
              className="rounded-full border border-border px-3 py-1 text-sm font-medium text-foreground transition-colors duration-150 hover:border-primary-soft-border hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              {c.name}
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}

// ───────────── Thông báo (bài đã đăng của chuyên mục thông báo, như trang /thong-bao) ─────────────
async function NoticesPanel() {
  const posts = await getPublicPosts({ category: CATEGORY_ANNOUNCEMENTS, page: 1, pageSize: NOTICE_COUNT });
  if (!posts) return <Empty>{UNAVAILABLE}</Empty>;
  if (posts.items.length === 0) return <Empty>Chưa có thông báo nào.</Empty>;
  return (
    <ul className="divide-y divide-border">
      {posts.items.slice(0, NOTICE_COUNT).map((p) => (
        <li key={p.id}>
          <Link href={`/tin-tuc/${p.slug}`} className={cn(rowLink, "flex items-baseline gap-4 py-2.5")}>
            <time dateTime={p.publishedAt} className="w-20 shrink-0 text-sm text-muted tabular-nums">
              {formatDate(p.publishedAt)}
            </time>
            <span className="line-clamp-1 font-medium text-foreground">{p.title}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ───────────── Tuyển sinh ─────────────
async function AdmissionPanel() {
  const [stats, posts] = await Promise.all([getAdmission(), getPublicPosts({ category: CATEGORY_ADMISSION, page: 1, pageSize: ADMISSION_POSTS })]);
  const latest = stats?.[0];
  const tiles = latest
    ? [
        { label: "Chỉ tiêu", value: latest.quota },
        { label: "Điểm chuẩn NV1", value: latest.benchmarkNv1 },
        { label: "Điểm chuẩn NV2", value: latest.benchmarkNv2 },
        { label: "Điểm chuẩn NV3", value: latest.benchmarkNv3 },
      ].filter((t): t is { label: string; value: number } => t.value !== null && t.value !== undefined)
    : [];
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <div className="space-y-3">
        <Heading>{latest ? `Năm ${latest.schoolYear}` : "Chỉ tiêu và điểm chuẩn"}</Heading>
        {tiles.length > 0 ? (
          <dl className="grid grid-cols-2 gap-3">
            {tiles.map((t) => (
              <div key={t.label} className="rounded-2xl border border-border bg-surface-muted p-3">
                <dt className="text-xs text-muted">{t.label}</dt>
                <dd className="text-xl font-bold text-navy tabular-nums">{t.value.toLocaleString("vi-VN")}</dd>
              </div>
            ))}
          </dl>
        ) : (
          <Empty>{stats ? "Chưa có số liệu tuyển sinh." : UNAVAILABLE}</Empty>
        )}
        <div className="flex flex-wrap gap-x-5 gap-y-2">
          <Link href={`/tuyen-sinh#${ADMISSION_PROFILE_ID}`} className={textLink}>
            Hồ sơ tuyển sinh
          </Link>
          <Link href="/lien-he" className={textLink}>
            Hỏi qua Liên hệ
          </Link>
        </div>
      </div>
      <div className="space-y-2">
        <Heading>Tin tuyển sinh mới</Heading>
        {!posts ? (
          <Empty>{UNAVAILABLE}</Empty>
        ) : posts.items.length === 0 ? (
          <Empty>Chưa có tin tuyển sinh.</Empty>
        ) : (
          <ul className="space-y-1">
            {posts.items.slice(0, ADMISSION_POSTS).map((p) => (
              <li key={p.id}>
                <Link href={`/tin-tuc/${p.slug}`} className={rowLink}>
                  <span className="line-clamp-2 font-medium text-foreground">{p.title}</span>
                  <time dateTime={p.publishedAt} className="text-xs text-muted">
                    {formatDate(p.publishedAt)}
                  </time>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ───────────── Lịch sự kiện (chỉ sự kiện toàn trường – GET /events công khai) ─────────────
async function EventsPanel() {
  const events = await getHomeEvents();
  if (!events) return <Empty>{UNAVAILABLE}</Empty>;
  if (events.length === 0) return <Empty>Chưa có sự kiện sắp tới.</Empty>;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {events.slice(0, EVENT_COUNT).map((e) => (
        <li key={e.id}>
          <Link href="/lich-su-kien" className={cn(rowLink, "flex items-center gap-3 p-2")}>
            <EventDateTile iso={e.startAt} small />
            <span className="min-w-0 space-y-0.5">
              <span className="line-clamp-1 font-semibold text-navy">{e.title}</span>
              <span className="flex flex-wrap gap-x-3 text-sm text-muted">
                <time dateTime={e.startAt}>{formatTime(e.startAt)}</time>
                {e.location && (
                  <span className="inline-flex min-w-0 items-center gap-1">
                    <MapPin className="size-3.5 shrink-0" aria-hidden />
                    <span className="line-clamp-1">{e.location}</span>
                  </span>
                )}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

// ───────────── Thư viện số ─────────────
const LIBRARY_SHORTCUTS: { href: string; label: string; note?: string; Icon: LucideIcon }[] = [
  { href: "/thu-vien/anh", label: "Thư viện ảnh", Icon: Images },
  { href: "/thu-vien?kind=AUDIO", label: "Sách nói", Icon: Headphones },
  { href: STUDENT_LOGIN.quiz, label: "Trắc nghiệm ôn tập", note: STUDENT_LOGIN_NOTE, Icon: ListChecks },
  { href: STUDENT_LOGIN.study, label: "Hỏi bài", note: STUDENT_LOGIN_NOTE, Icon: MessageCircleQuestion },
];

async function LibraryData() {
  const library = await getHomeLibrary();
  if (!library) return <Empty>{UNAVAILABLE}</Empty>;
  const roots = library.categories.filter((c) => !c.parentId);
  const books = library.newest.slice(0, BOOK_COUNT);
  return (
    <>
      <div className="space-y-2">
        <Heading>Danh mục</Heading>
        {roots.length === 0 ? (
          <Empty>Chưa có danh mục.</Empty>
        ) : (
          <ul className="space-y-0.5">
            {roots.map((c) => (
              <li key={c.id}>
                <Link href={`/thu-vien?category=${encodeURIComponent(c.slug)}`} className={cn(rowLink, "flex justify-between gap-3 text-sm")}>
                  <span className="font-medium text-foreground">{c.name}</span>
                  <span className="text-muted tabular-nums">{c.itemCount}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-2">
        <Heading>Tài liệu mới</Heading>
        {books.length === 0 ? (
          <Empty>Chưa có tài liệu.</Empty>
        ) : (
          <ul className="space-y-1">
            {books.map((b) => (
              <li key={b.id}>
                <Link href={`/thu-vien/tai-lieu/${b.slug}`} className={rowLink}>
                  <span className="line-clamp-1 font-medium text-foreground">{b.title}</span>
                  <span className="text-xs text-muted">{[b.subjectName, b.gradeLevel ? `Khối ${b.gradeLevel}` : null].filter(Boolean).join(" · ") || b.categoryName}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function LibraryPanel() {
  return (
    <div className="grid gap-8 lg:grid-cols-3">
      <Suspense fallback={<Skeleton lines={4} label="Đang tải thư viện…" className="lg:col-span-2" />}>
        <LibraryData />
      </Suspense>
      <div className="space-y-2">
        <Heading>Lối tắt</Heading>
        <ul className="space-y-0.5">
          {LIBRARY_SHORTCUTS.map(({ href, label, note, Icon }) => (
            <li key={href}>
              <Link href={href} className={cn(rowLink, "flex items-start gap-2.5")}>
                <Icon className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
                <span>
                  <span className="block text-sm font-medium text-foreground">{label}</span>
                  {note && <span className="block text-xs text-muted">{note}</span>}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// ───────────── Liên hệ ─────────────
async function ContactData() {
  const { address, phone, email, mapLink } = contactOf(await getSiteSettings());
  return (
    <div className="space-y-3">
      <dl className="space-y-2 text-sm">
        {[
          ["Địa chỉ", address],
          ["Điện thoại", phone],
          ["Email", email],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-muted">{label}</dt>
            <dd className="font-medium text-foreground">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <a href={mapLink} target="_blank" rel="noopener noreferrer" className={textLink}>
          Xem bản đồ
          <span className="sr-only"> (mở thẻ mới)</span>
        </a>
        <Link
          href="/lien-he"
          className="inline-flex h-10 items-center rounded-xl bg-primary px-4 text-sm font-semibold text-primary-foreground transition-colors duration-150 hover:bg-primary-hover focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:outline-none"
        >
          Gửi câu hỏi
        </Link>
      </div>
    </div>
  );
}

function ContactPanel() {
  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <Suspense fallback={<Skeleton lines={4} label="Đang tải thông tin liên hệ…" />}>
        <ContactData />
      </Suspense>
      <div className="space-y-2 rounded-2xl border border-border bg-surface-muted p-4">
        <Heading>Dành cho học sinh &amp; phụ huynh</Heading>
        <ul className="space-y-1">
          {ACCOUNT_LINKS.map((a) => (
            <li key={a.href}>
              <Link href={a.href} className={cn(rowLink, "hover:bg-surface")}>
                <span className="block text-sm font-medium text-primary">{a.label}</span>
                <span className="block text-xs text-muted">{a.hint}</span>
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

// Nội dung từng hộp theo mục menu (mục chỉ có ở ngăn kéo điện thoại – Trang chủ – không có hộp).
const PANEL_BODIES: Partial<Record<PublicNavId, { more: string; body: () => ReactNode }>> = {
  "gioi-thieu": { more: "Xem trang giới thiệu", body: () => <AboutPanel /> },
  "khoi-lop": { more: "Xem các khối lớp", body: () => <GradesPanel /> },
  "tin-tuc": { more: "Xem tất cả tin tức", body: () => <NewsPanel /> },
  "thong-bao": { more: "Xem tất cả thông báo", body: () => <NoticesPanel /> },
  "tuyen-sinh": { more: "Xem thông tin tuyển sinh", body: () => <AdmissionPanel /> },
  "lich-su-kien": { more: "Xem lịch sự kiện", body: () => <EventsPanel /> },
  "thu-vien": { more: "Vào thư viện số", body: () => <LibraryPanel /> },
  "lien-he": { more: "Xem trang liên hệ", body: () => <ContactPanel /> },
};

// Hộp của mọi mục trên menu ngang, dựng sẵn ở server để truyền vào MegaNav (client) qua prop.
export function megaPanels(): Partial<Record<PublicNavId, ReactNode>> {
  const panels: Partial<Record<PublicNavId, ReactNode>> = {};
  for (const item of PUBLIC_NAV) {
    const spec = PANEL_BODIES[item.id];
    if (item.desktop === false || !spec) continue;
    panels[item.id] = (
      <PanelLayout item={item} more={spec.more}>
        {spec.body()}
      </PanelLayout>
    );
  }
  return panels;
}
