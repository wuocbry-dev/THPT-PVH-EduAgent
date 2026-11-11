import type { Metadata } from "next";
import { SettingsForm } from "@/features/settings";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Cấu hình hệ thống" };

export default function SettingsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Cấu hình hệ thống" />
      <SettingsForm />
    </div>
  );
}
