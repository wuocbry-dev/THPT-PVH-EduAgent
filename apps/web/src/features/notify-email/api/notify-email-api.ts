import type { EmailCategory, EmailStatsDto, ImportantQuotaDto, NotificationPreferencesDto, NotifyEmailDto } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

// Bước 43: email nhận thông báo và cài đặt nhận tin của chính mình; trang xác minh/huỷ nhận (công khai, token mờ).
export function getNotifyEmail() {
  return api<NotifyEmailDto>("/me/notify-email");
}

// Thêm/đổi/xoá email nhận thông báo phải nhập lại mật khẩu hiện tại (email này nhận được link quên mật khẩu).
export function setNotifyEmail(email: string, password: string) {
  return api<NotifyEmailDto>("/me/notify-email", { method: "PUT", body: JSON.stringify({ email, password }) });
}

export function removeNotifyEmail(password: string) {
  return api<NotifyEmailDto>("/me/notify-email", { method: "DELETE", body: JSON.stringify({ password }) });
}

export function resendNotifyEmail() {
  return api<NotifyEmailDto>("/me/notify-email/resend", { method: "POST" });
}

export function verifyLoginEmail() {
  return api<NotifyEmailDto>("/me/login-email/verify", { method: "POST" });
}

// Bổ sung bước 43: dùng email cá nhân đã xác minh để đăng nhập (chủ tài khoản nhập lại mật khẩu; quản trị bật hộ).
export function setNotifyLogin(enabled: boolean, password: string) {
  return api<NotifyEmailDto>("/me/notify-email/login", { method: "PUT", body: JSON.stringify({ enabled, password }) });
}

export function setNotifyLoginFor(userId: string, enabled: boolean) {
  return api<{ personalEmailLogin: boolean }>(`/users/${userId}/notify-email-login`, { method: "PUT", body: JSON.stringify({ enabled }) });
}

export function getNotificationPreferences() {
  return api<NotificationPreferencesDto>("/me/notification-preferences");
}

export interface PreferencesInput {
  categories?: { category: EmailCategory; emailEnabled: boolean }[];
  alsoRegular?: boolean;
  quietStart?: string | null;
  quietEnd?: string | null;
}

export function saveNotificationPreferences(input: PreferencesInput) {
  return api<NotificationPreferencesDto>("/me/notification-preferences", { method: "PUT", body: JSON.stringify(input) });
}

export function confirmEmailToken(token: string) {
  return api<{ ok: true }>("/public/email/verify", { method: "POST", body: JSON.stringify({ token }) });
}

export function unsubscribeEmail(token: string) {
  return api<{ category: EmailCategory; name: string }>("/public/email/unsubscribe", { method: "POST", body: JSON.stringify({ token }) });
}

export function sendBulkVerification() {
  return api<{ queued: number }>("/email-verification/bulk", { method: "POST" });
}

export function getEmailStats() {
  return api<EmailStatsDto>("/monitoring/email");
}

export interface ImportantPreview extends ImportantQuotaDto {
  recipients: number;
  emailRecipients: number;
}

export function importantPreview(target: { audience: string; gradeLevel?: number | null; classId?: string | null }) {
  return api<ImportantPreview>("/announcements/important-preview", { method: "POST", body: JSON.stringify(target) });
}
