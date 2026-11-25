import type { GalleryItemDto, SettingDto, UpdateSettingsRequest } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

export function getSettings() {
  return api<SettingDto[]>("/settings");
}

export function updateSettings(body: UpdateSettingsRequest) {
  return api<SettingDto[]>("/settings", { method: "PATCH", body: JSON.stringify(body) });
}

// Ảnh và video trong các bài đã đăng (nguồn duy nhất để chọn ảnh/video banner trang chủ: media đã công khai sẵn).
export function getPublishedMedia() {
  return api<GalleryItemDto[]>("/public/gallery");
}
