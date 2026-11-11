import type { Metadata } from "next";
import { Inbox } from "@/features/announcements";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Thông báo" };

export default function StudentInboxPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Thông báo" description="Thông báo của trường, khối và lớp em, cùng các thông báo tự động (có điểm mới, thời khoá biểu thay đổi…)." />
      <Inbox />
    </div>
  );
}
