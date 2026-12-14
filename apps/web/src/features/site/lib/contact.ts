import type { PublicSettingsDto } from "@pvh/shared";
import { DEFAULT_ADDRESS, PENDING, SCHOOL_NAME } from "./school-info";

// Thông tin liên lạc từ cấu hình công khai (trang Liên hệ và hộp Liên hệ của menu dùng chung). Thiếu thì "Đang cập nhật".
export function contactOf(settings: PublicSettingsDto) {
  const address = settings["school.address"] ?? DEFAULT_ADDRESS;
  const query = encodeURIComponent(`${settings["school.name"] ?? SCHOOL_NAME}, ${address}`);
  return {
    address,
    phone: settings["school.phone"] ?? PENDING,
    email: settings["school.email"] ?? PENDING,
    // Có thể đặt school.map_url trong system_settings để trỏ đúng vị trí; mặc định tìm theo địa chỉ.
    mapLink: settings["school.map_url"] ?? `https://www.google.com/maps/search/?api=1&query=${query}`,
    mapQuery: query,
  };
}
