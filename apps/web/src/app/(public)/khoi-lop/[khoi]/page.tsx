import { parseGradeLevel, PUBLIC_GRADE_LEVELS } from "@pvh/shared";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { GradePage, Loading } from "@/features/site";

// Bước 57 – trang một khối (/khoi-lop/10|11|12). Khối khác → 404.
export function generateStaticParams() {
  return PUBLIC_GRADE_LEVELS.map((level) => ({ khoi: String(level) }));
}

export async function generateMetadata({ params }: PageProps<"/khoi-lop/[khoi]">): Promise<Metadata> {
  const level = parseGradeLevel((await params).khoi);
  // Gọi notFound() ở đây (trước khi stream nội dung) để phản hồi có mã HTTP 404 thật.
  if (!level) notFound();
  return {
    title: `Khối ${level}`,
    description: `Lớp học, môn học và tài liệu của khối ${level} – Trường THPT Phan Văn Hớn.`,
    alternates: { canonical: `/khoi-lop/${level}` },
  };
}

export default function GradeRoute({ params }: PageProps<"/khoi-lop/[khoi]">) {
  return (
    <Suspense fallback={<Loading text="Đang tải khối lớp…" />}>
      <GradeByParam params={params} />
    </Suspense>
  );
}

// Đọc params trong <Suspense> (cacheComponents).
async function GradeByParam({ params }: Pick<PageProps<"/khoi-lop/[khoi]">, "params">) {
  const level = parseGradeLevel((await params).khoi);
  if (!level) notFound();
  return <GradePage level={level} />;
}
