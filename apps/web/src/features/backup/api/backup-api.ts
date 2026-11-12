import type { AuthMeDto, BackupDownloadDto, BackupDto, BackupOverviewDto } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

// Sao lưu CSDL (bước 32). Xem: system:read; sao lưu ngay, tải về: setting:manage (server kiểm tra).
export const getBackups = () => api<BackupOverviewDto>("/backups");
export const getMe = () => api<AuthMeDto>("/auth/me");
export const backupNow = () => api<BackupDto>("/backups", { method: "POST" });
// Tải về phải nhập lại mật khẩu; trả URL ký sẵn 5 phút (không lưu lại ở đâu).
export const requestDownload = (id: string, password: string) =>
  api<BackupDownloadDto>(`/backups/${id}/download`, { method: "POST", body: JSON.stringify({ password }) });
