import type { Metadata } from "next";
import { LibraryShelf } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Tủ sách của tôi" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Tủ sách của tôi" description="Tài liệu đang đọc dở và tài liệu yêu thích trong thư viện số." />
      <LibraryShelf />
    </div>
  );
}
