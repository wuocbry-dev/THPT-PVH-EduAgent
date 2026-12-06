import type { Metadata } from "next";
import { SocialConnections } from "@/features/social";
import { PageHeader } from "@/shared/ui";

export const metadata: Metadata = { title: "Kết nối mạng xã hội" };

export default function SocialConnectionsPage() {
  return (
    <div className="space-y-6">
      <PageHeader
        title="Kết nối mạng xã hội"
        description="Kết nối Fanpage của trường để BGH và Biên tập hẹn đăng bài lên Facebook. Quản trị chỉ kết nối, không soạn hay đăng bài."
      />
      <SocialConnections />
    </div>
  );
}
