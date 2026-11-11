import type { Metadata } from "next";
import { LibraryShelf } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Tủ sách của em" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Tủ sách của em" description="Sách, sách nói, video em đang đọc dở và đã đánh dấu yêu thích trong thư viện số." />
      <LibraryShelf />
    </div>
  );
}
