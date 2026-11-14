import { getSiteSettings } from "../api/get-site-settings";
import { PublicAsk } from "./public-ask";

// Chỉ hiện ô "Hỏi nhà trường" khi nhà trường đã bật (agent.public_enabled). Đọc cấu hình công khai có cache nên đặt trong
// <Suspense>; đổi cấu hình thì API làm mới tag "settings".
export async function PublicAskSlot() {
  const settings = await getSiteSettings();
  return settings["site.assistant_enabled"] === "true" ? <PublicAsk /> : null;
}
