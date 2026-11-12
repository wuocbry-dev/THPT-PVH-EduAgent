import type { Metadata } from "next";
import { BackupManager } from "@/features/backup";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Sao lưu dữ liệu" };

export default function BackupPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Sao lưu dữ liệu"
        description="Cơ sở dữ liệu được sao lưu mỗi đêm, mã hoá rồi cất vào kho riêng tư. Giữ 7 bản gần nhất theo ngày và 4 bản Chủ nhật gần nhất."
      />
      <BackupManager />
    </div>
  );
}
