import type { Metadata } from "next";
import { LibraryManager } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Danh mục thư viện" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Danh mục thư viện" description="Danh mục hiện trên trang thư viện số (tối đa hai cấp). Danh mục còn tài liệu không xoá được." />
      <LibraryManager tabs={["danh-muc"]} />
    </div>
  );
}
