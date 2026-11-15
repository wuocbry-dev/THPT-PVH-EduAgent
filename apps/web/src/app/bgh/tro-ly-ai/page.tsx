import type { Metadata } from "next";
import { Suspense } from "react";
import { AssistantScreen } from "@/features/assistant";
import { PageHeader, Skeleton } from "@/shared/ui";

export const metadata: Metadata = { title: "Trợ lý AI" };

export default function AgentPage() {
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Trợ lý AI" description="Cùng AI Agent với kênh Telegram: trợ lý chỉ làm được những việc mà vai trò của bạn được phép. Ở trang khác, mở trợ lý bằng nút tròn góc phải." />
      <Suspense fallback={<Skeleton lines={6} />}>
        <AssistantScreen mode="staff" />
      </Suspense>
    </div>
  );
}
