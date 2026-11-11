import type { Metadata } from "next";
import { UserManager } from "@/features/users";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Người dùng" };

export default function UsersPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Người dùng" className="print:hidden" />
      <UserManager />
    </div>
  );
}
