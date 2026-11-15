import { LIBRARY_KIND_NAMES, LIBRARY_SOURCE_NAMES, scoutAttribution, type LibraryItemDto } from "@pvh/shared";
import Link from "next/link";
import { LibraryQuizzes } from "@/features/quizzes";
import { formatDate } from "@/shared/lib/format";
import { mediaSrc } from "@/shared/lib/media-url";
import { CoverImage } from "@/shared/ui";
import { LibraryReader } from "./library-reader";
import { ExternalLinkButton, ReportProblemButton } from "./library-report";

const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.ceil(bytes / 1024)} KB`);

// Trang một tài liệu: thông tin, nguồn và giấy phép, nút đọc/nghe/xem (cần đăng nhập), tải về nếu tài liệu cho phép.
export function LibraryItemView({ item }: { item: LibraryItemDto }) {
  const facts: [string, string | null][] = [
    ["Loại", LIBRARY_KIND_NAMES[item.kind]],
    ["Danh mục", item.categoryName],
    ["Tác giả", item.author],
    ["Nhà xuất bản", [item.publisher, item.publishYear].filter(Boolean).join(", ") || null],
    ["Môn học", item.subjectName],
    ["Khối", item.gradeLevel ? `Khối ${item.gradeLevel}` : null],
    ["Dành cho", item.audienceLabel],
    ["Nguồn", LIBRARY_SOURCE_NAMES[item.source]],
    ["Giấy phép, xuất xứ", item.license],
    ["Dung lượng", item.fileSize ? sizeText(item.fileSize) : null],
    ["Ngày đăng", item.publishedAt ? formatDate(item.publishedAt) : null],
    ["Lượt đọc", String(item.viewCount)],
  ];
  return (
    <article className="space-y-6">
      <p className="text-sm">
        <Link href="/thu-vien" className="underline">
          Thư viện số
        </Link>{" "}
        ›{" "}
        <Link href={`/thu-vien?category=${item.categorySlug}`} className="underline">
          {item.categoryName}
        </Link>
      </p>
      <div className="grid gap-6 md:grid-cols-[220px_1fr]">
        <CoverImage
          src={item.coverUrl ? mediaSrc(item.coverUrl) : null}
          alt={item.coverUrl ? `Bìa: ${item.title}` : ""}
          label={LIBRARY_KIND_NAMES[item.kind]}
          loading="eager"
          className="mx-auto aspect-[3/4] w-32 rounded-xl border border-border sm:w-48 md:w-full"
        />
        <div className="min-w-0 space-y-4">
          <h1 className="text-2xl font-bold leading-tight">{item.title}</h1>
          {item.origin === "AI_SCOUT" && item.scoutSourceName && <p className="text-sm text-muted">{scoutAttribution(item.scoutSourceName)}</p>}
          {item.description && <p className="whitespace-pre-line opacity-90">{item.description}</p>}
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            {facts
              .filter(([, value]) => value)
              .map(([label, value]) => (
                <div key={label} className="contents">
                  <dt className="text-muted">{label}</dt>
                  <dd className="min-w-0 break-words">{value}</dd>
                </div>
              ))}
          </dl>
        </div>
      </div>
      {item.kind === "LINK" && item.externalUrl ? <ExternalLinkButton url={item.externalUrl} /> : <LibraryReader item={item} />}
      {/* Chỉ người đã đăng nhập (đọc được tài liệu) mới báo được. */}
      {item.favorite !== undefined && (
        <div className="flex justify-end">
          <ReportProblemButton itemId={item.id} />
        </div>
      )}
      {item.favorite !== undefined && <LibraryQuizzes libraryItemId={item.id} />}
    </article>
  );
}
