import type { Metadata } from "next";
import { LibraryCandidates } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Đề xuất từ trợ lý" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Đề xuất từ trợ lý" description="Tài liệu trợ lý thư viện tìm ở các nguồn được phép. Chưa duyệt thì không ai thấy; mở nguồn gốc, kiểm giấy phép và nội dung trước khi đăng." />
      <LibraryCandidates />
    </div>
  );
}
