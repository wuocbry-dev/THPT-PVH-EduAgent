import type { GalleryItemDto, MediaPresignDto, SettingDto, SiteMediaDto, UpdateSettingsRequest } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";
import { putUpload } from "@/shared/lib/put-upload";

export function getSettings() {
  return api<SettingDto[]>("/settings");
}

export function updateSettings(body: UpdateSettingsRequest) {
  return api<SettingDto[]>("/settings", { method: "PATCH", body: JSON.stringify(body) });
}

// Ảnh/video chọn được làm banner trang chủ (bước 49): tệp quản trị tải riêng cho banner, và media của các bài đã đăng.
export type HeroMediaItem = { mediaId: string; url: string; kind: "IMAGE" | "VIDEO"; size: number } & (
  | { source: "site"; createdAt: string; inUse: boolean }
  | { source: "post"; postTitle: string }
);

const fromSite = (m: SiteMediaDto): HeroMediaItem => ({ ...m, source: "site" });

export async function getHeroMedia(): Promise<HeroMediaItem[]> {
  const [site, posts] = await Promise.all([api<SiteMediaDto[]>("/settings/media"), api<GalleryItemDto[]>("/public/gallery")]);
  return [
    ...site.map(fromSite),
    ...posts.map(
      ({ mediaId, url, kind, size, postTitle }): HeroMediaItem => ({ mediaId, url, kind, size, postTitle, source: "post" }),
    ),
  ];
}

// Tải ảnh/video từ máy lên cho banner: xin URL ký sẵn → PUT thẳng lên kho → máy chủ kiểm tra loại và dung lượng thật.
export async function uploadSiteMedia(file: File, onProgress?: (percent: number) => void): Promise<HeroMediaItem> {
  const presign = await api<MediaPresignDto>("/settings/media/presign", {
    method: "POST",
    body: JSON.stringify({ mimeType: file.type, size: file.size }),
  });
  await putUpload(file, presign, onProgress);
  return fromSite(await api<SiteMediaDto>(`/settings/media/${presign.id}/complete`, { method: "POST" }));
}

export function deleteSiteMedia(mediaId: string) {
  return api<void>(`/settings/media/${mediaId}`, { method: "DELETE" });
}
