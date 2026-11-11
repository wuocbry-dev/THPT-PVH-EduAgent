import type { GalleryItemDto, SettingDto, UpdateSettingsRequest } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

export function getSettings() {
  return api<SettingDto[]>("/settings");
}

export function updateSettings(body: UpdateSettingsRequest) {
  return api<SettingDto[]>("/settings", { method: "PATCH", body: JSON.stringify(body) });
}

// Ảnh trong các bài đã đăng (nguồn duy nhất để chọn ảnh banner trang chủ: ảnh đã công khai sẵn).
export function getPublishedImages() {
  return api<GalleryItemDto[]>("/public/gallery").then((items) => items.filter((i) => i.kind === "IMAGE"));
}
