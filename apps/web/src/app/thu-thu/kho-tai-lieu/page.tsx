import type { Metadata } from "next";
import { LibraryManager } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Kho tài liệu" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Kho tài liệu" description="Mọi tài liệu của thư viện số: sửa thông tin, ẩn khỏi thư viện, hiện lại hoặc xoá." />
      <LibraryManager tabs={["kho"]} />
    </div>
  );
}
