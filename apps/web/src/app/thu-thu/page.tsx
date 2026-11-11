import type { Metadata } from "next";
import Link from "next/link";
import { LibraryManager } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Tổng quan" };

export default function LibrarianHomePage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Thư viện số" description={<>Thống kê lượt đọc. Tài liệu giáo viên gửi nằm ở <Link href="/thu-thu/duyet-tai-lieu" className="underline">Hàng chờ duyệt</Link>; trang công khai:{" "} <Link href="/thu-vien" className="underline">/thu-vien</Link>.</>} />
      <LibraryManager tabs={["thong-ke"]} />
    </div>
  );
}
