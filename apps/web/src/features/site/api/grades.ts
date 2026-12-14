import type { LibraryListDto, PublicGradeLevel, PublicGradesDto } from "@pvh/shared";
import { cacheLife, cacheTag } from "next/cache";
import { load } from "@/shared/lib/public-api";

// Bước 57 – mục "Khối lớp" (server, `use cache`, không throw: API lỗi → null, chỉ nhớ vài giây để thử lại sớm).
// Lớp/định mức đổi chậm nên cache theo giờ (chưa có tag "academic"). Tag "library": số tài liệu theo khối phải khớp
// /thu-vien?khoi=N (cùng tag), nên duyệt/ẩn tài liệu làm mới luôn số này.
export async function getPublicGrades(): Promise<PublicGradesDto | null> {
  "use cache";
  cacheTag("library");
  const { data } = await load<PublicGradesDto>("/public/grades");
  if (data) cacheLife("hours");
  else cacheLife("seconds");
  return data;
}

// Vài tài liệu mới của một khối (khối của nội dung, đúng điều kiện của Thư viện số lọc theo khối) cho trang khối.
export async function getGradeLibrary(level: PublicGradeLevel): Promise<LibraryListDto | null> {
  "use cache";
  cacheTag("library");
  const { data } = await load<LibraryListDto>(`/public/library/items?gradeLevel=${level}&page=1&pageSize=4`);
  if (data) cacheLife({ stale: 60, revalidate: 300, expire: 3600 });
  else cacheLife("seconds");
  return data;
}
