import type { Metadata } from "next";
import { AgentMonitor } from "@/features/monitoring";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Giám sát AI" };

export default function AgentMonitorPage() {
  return (
    <div className="space-y-6">
      <PageHeader title="Giám sát AI" description="Số lệnh, tool được gọi, thao tác chờ xác nhận, hạn mức và công tắc khẩn cấp. Chỉ có số lượng và tên tool, không có nội dung trò chuyện." />
      <AgentMonitor />
    </div>
  );
}
