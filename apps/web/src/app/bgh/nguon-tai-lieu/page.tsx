import type { Metadata } from "next";
import { LibrarySources } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Nguồn tài liệu" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Nguồn tài liệu" description="Các trang mà trợ lý thư viện được tìm tài liệu, cùng mức lưu tối đa (lưu tệp hay chỉ liên kết) và giấy phép của từng nguồn." />
      <LibrarySources />
    </div>
  );
}
