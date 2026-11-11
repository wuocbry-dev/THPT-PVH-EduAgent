import type { Metadata } from "next";
import { RoleMatrix } from "@/features/users";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Vai trò và quyền" };

export default function RolesPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Vai trò và quyền" />
      <RoleMatrix />
    </div>
  );
}
