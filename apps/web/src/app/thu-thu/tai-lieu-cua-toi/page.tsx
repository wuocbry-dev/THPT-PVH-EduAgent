import type { Metadata } from "next";
import { LibrarySubmissions } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Tài liệu tôi gửi" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Tài liệu tôi gửi" description="Soạn tài liệu, tải file (PDF, MP3, MP4/WebM) và ảnh bìa; ghi rõ nguồn và giấy phép." />
      <LibrarySubmissions />
    </div>
  );
}
