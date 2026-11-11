import type { Metadata } from "next";
import { ContactManager } from "@/features/contacts";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Liên hệ" };

export default function ContactsPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Liên hệ từ website" />
      <ContactManager />
    </div>
  );
}
