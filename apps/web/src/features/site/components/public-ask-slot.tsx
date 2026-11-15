import { AssistantBubble } from "@/features/assistant";
import { getSiteSettings } from "../api/get-site-settings";

// Bước 42: ô "Hỏi nhà trường" dùng khung chat chung (bong bóng). Chế độ khách chỉ hiện khi nhà trường đã bật
// (agent.public_enabled, cờ site.assistant_enabled); trang mở bởi người đã đăng nhập (tài liệu thư viện) dùng chế độ của người
// đó. Đọc cấu hình công khai có cache nên đặt trong <Suspense>; đổi cấu hình thì API làm mới tag "settings".
export async function PublicAskSlot() {
  const settings = await getSiteSettings();
  return <AssistantBubble mode="public" userId={null} permissions={[]} portalPath={null} publicEnabled={settings["site.assistant_enabled"] === "true"} />;
}
