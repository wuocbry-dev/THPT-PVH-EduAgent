import type {
  AnnouncementDto,
  AnnouncementRevisionDto,
  AudienceTargetsDto,
  CreateAnnouncementRequest,
  InboxDto,
  PrivateFileUrlDto,
  UpdateAnnouncementRequest,
} from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

const json = (method: string, body?: unknown): RequestInit => ({
  method,
  ...(body === undefined ? {} : { body: JSON.stringify(body) }),
});

export const getInbox = () => api<InboxDto>("/announcements/inbox");

export const markRead = (body: { announcementIds?: string[]; notificationIds?: string[]; all?: boolean }) =>
  api<{ unread: number }>("/announcements/inbox/read", json("POST", body));

export const getAnnouncementTargets = () => api<AudienceTargetsDto>("/announcements/targets");

export const listSentAnnouncements = () => api<AnnouncementDto[]>("/announcements/sent");

export const createAnnouncement = (body: CreateAnnouncementRequest) => api<AnnouncementDto>("/announcements", json("POST", body));

export const deleteAnnouncement = (id: string) => api<void>(`/announcements/${id}`, json("DELETE"));

// Bước 37: sửa (có lịch sử), huỷ hẹn giờ, tệp/ảnh ở kho riêng tư (URL ký sẵn 5 phút).
export const updateAnnouncement = (id: string, body: UpdateAnnouncementRequest) => api<AnnouncementDto>(`/announcements/${id}`, json("PATCH", body));

export const cancelAnnouncement = (id: string) => api<AnnouncementDto>(`/announcements/${id}/cancel`, json("POST"));

export const getAnnouncementRevisions = (id: string) => api<AnnouncementRevisionDto[]>(`/announcements/${id}/revisions`);

export const announcementFileUrl = (id: string, fileId: string) => api<PrivateFileUrlDto>(`/announcements/${id}/files/${fileId}/access`, json("POST"));
