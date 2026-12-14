import { defaultGradeLevel } from "@pvh/shared";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getPublicGrades, Loading } from "@/features/site";

export const metadata: Metadata = { title: "Khối lớp", robots: { index: false, follow: true } };

// Bước 57 – /khoi-lop (gõ tay) chuyển sang khối nhỏ nhất đang có lớp, chưa có dữ liệu thì khối 10.
// Menu trỏ thẳng /khoi-lop/10 nên người bấm menu không qua bước này.
export default function GradesIndex() {
  return (
    <Suspense fallback={<Loading text="Đang mở khối lớp…" />}>
      <GoToGrade />
    </Suspense>
  );
}

async function GoToGrade(): Promise<never> {
  const data = await getPublicGrades();
  redirect(`/khoi-lop/${defaultGradeLevel(data?.grades)}`);
}
