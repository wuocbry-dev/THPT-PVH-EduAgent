import type { Metadata } from "next";
import { LibraryManager } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Thư viện số" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Thư viện số" description="Duyệt tài liệu giáo viên gửi, quản lý kho tài liệu và danh mục, xem thống kê lượt đọc." />
      <LibraryManager />
    </div>
  );
}
