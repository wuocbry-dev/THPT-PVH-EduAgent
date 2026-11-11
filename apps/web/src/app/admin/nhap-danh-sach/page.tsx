import type { Metadata } from "next";
import { RosterImport } from "@/features/roster";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Nhập danh sách" };

export default function RosterImportPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Nhập danh sách giáo viên / học sinh" className="print:hidden" />
      <RosterImport />
    </div>
  );
}
