import type { ActivateRequest, AuthMeDto, ChangePasswordRequest, LoginRequest, ResetPasswordRequest } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

export function login(body: LoginRequest) {
  return api<AuthMeDto>("/auth/login", { method: "POST", body: JSON.stringify(body) });
}

export function activateAccount(body: ActivateRequest) {
  return api<AuthMeDto>("/auth/activate", { method: "POST", body: JSON.stringify(body) });
}

export function logout() {
  return api<void>("/auth/logout", { method: "POST" });
}

export function changePassword(body: ChangePasswordRequest) {
  return api<void>("/auth/change-password", { method: "POST", body: JSON.stringify(body) });
}

// Nhận email hoặc mã đăng nhập. studentHint = đã nhập mã (không phải email): luôn hiện hướng dẫn cho học sinh.
export function forgotPassword(identifier: string) {
  return api<{ message: string; studentHint: boolean }>("/auth/forgot-password", { method: "POST", body: JSON.stringify({ identifier }) });
}

export function resetPassword(body: ResetPasswordRequest) {
  return api<void>("/auth/reset-password", { method: "POST", body: JSON.stringify(body) });
}
