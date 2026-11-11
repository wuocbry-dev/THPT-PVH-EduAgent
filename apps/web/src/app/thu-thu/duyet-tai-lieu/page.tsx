import type { Metadata } from "next";
import { LibraryManager } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Hàng chờ duyệt" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Hàng chờ duyệt" description="Kiểm tra nội dung, nguồn và giấy phép trước khi đăng. Từ chối phải ghi lý do để người gửi sửa." />
      <LibraryManager tabs={["duyet"]} />
    </div>
  );
}
