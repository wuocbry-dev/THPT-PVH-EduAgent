import type { Metadata } from "next";
import { RolloverAdminStatus } from "@/features/rollover";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Chuyển năm học" };

export default function AdminRolloverPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Chuyển năm học" description="Trạng thái lần chuyển năm học gần nhất. Việc chuyển năm do Ban giám hiệu thực hiện." />
      <RolloverAdminStatus />
    </div>
  );
}
