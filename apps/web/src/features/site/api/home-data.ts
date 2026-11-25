import type { EventDto, GalleryItemDto, LibraryHomeDto, PublicStatsDto, PublicVideoDto } from "@pvh/shared";
import { cacheLife, cacheTag } from "next/cache";
import { load } from "@/shared/lib/public-api";

// Bước 49 – dữ liệu các khối trang chủ (server, `use cache`). Hàm không throw: API lỗi → null, chỉ nhớ vài giây để thử lại sớm,
// khối tương ứng tự ẩn. Chỉ trang chủ dùng nên đặt trong feature site (không nhập sâu vào feature khác).

const minutes = () => cacheLife({ stale: 60, revalidate: 300, expire: 3600 });

// Dải số liệu: chỉ tổng số, đổi chậm nên cache theo giờ (vẫn làm mới khi thư viện/lịch đổi).
export async function getHomeStats(): Promise<PublicStatsDto | null> {
  "use cache";
  cacheTag("library", "events");
  const { data } = await load<PublicStatsDto>("/public/stats");
  if (data) cacheLife("hours");
  else cacheLife("seconds");
  return data;
}

export async function getHomeVideos(): Promise<PublicVideoDto[] | null> {
  "use cache";
  cacheTag("posts");
  const { data } = await load<PublicVideoDto[]>("/public/videos");
  if (data) minutes();
  else cacheLife("seconds");
  return data;
}

export async function getHomeGallery(): Promise<GalleryItemDto[] | null> {
  "use cache";
  cacheTag("posts");
  const { data } = await load<GalleryItemDto[]>("/public/gallery");
  if (data) minutes();
  else cacheLife("seconds");
  return data;
}

export async function getHomeLibrary(): Promise<LibraryHomeDto | null> {
  "use cache";
  cacheTag("library");
  const { data } = await load<LibraryHomeDto>("/public/library/home");
  if (data) minutes();
  else cacheLife("seconds");
  return data;
}

export async function getHomeEvents(): Promise<EventDto[] | null> {
  "use cache";
  cacheTag("events");
  const { data } = await load<EventDto[]>("/events");
  if (data) minutes();
  else cacheLife("seconds");
  return data;
}
