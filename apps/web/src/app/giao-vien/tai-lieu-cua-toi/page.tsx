import type { Metadata } from "next";
import { LibrarySubmissions } from "@/features/library";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Tài liệu tôi gửi" };

export default function Page() {
  return (
    <div className="space-y-6">
      <PageHeader title="Tài liệu tôi gửi" description="Đóng góp tài liệu cho thư viện số: soạn, tải file, gửi thủ thư duyệt. Bị từ chối thì xem lý do, sửa và gửi lại." />
      <LibrarySubmissions />
    </div>
  );
}
