import type { Metadata } from "next";
import { AuditExport, AuditLogViewer } from "@/features/audit";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Nhật ký hoạt động" };

export default function AuditLogPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Nhật ký hoạt động" />
      <AuditExport />
      <AuditLogViewer />
    </div>
  );
}
