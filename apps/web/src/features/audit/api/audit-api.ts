import type { AuditFiltersDto, AuditLogPageDto } from "@pvh/shared";
import { api, apiFetch, parseResponse } from "@/shared/lib/api-client";
import { fromDateTimeLocal } from "@/shared/lib/format";

export interface AuditFilters {
  userId: string;
  channel: string;
  action: string;
  // giá trị <input type="datetime-local">
  from: string;
  to: string;
}

export const AUDIT_PAGE_SIZE = 30;

export function listAuditLogs(filters: AuditFilters, cursor?: string) {
  const params = new URLSearchParams({ limit: String(AUDIT_PAGE_SIZE) });
  if (filters.userId) params.set("userId", filters.userId);
  if (filters.channel) params.set("channel", filters.channel);
  if (filters.action.trim()) params.set("action", filters.action.trim());
  if (filters.from) params.set("from", fromDateTimeLocal(filters.from));
  if (filters.to) params.set("to", fromDateTimeLocal(filters.to));
  if (cursor) params.set("cursor", cursor);
  return api<AuditLogPageDto>(`/audit-logs?${params}`);
}

export function getAuditFilters() {
  return api<AuditFiltersDto>("/audit-logs/filters");
}

// Bước 37: xuất nhật ký ra CSV (cần nhập lại mật khẩu); tải tệp về máy.
export async function exportAuditLogs(from: string, to: string, password: string): Promise<void> {
  const res = await apiFetch("/audit-logs/export", { method: "POST", body: JSON.stringify({ from, to, password }) });
  if (!res.ok) await parseResponse<never>(res);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = `nhat-ky-${from.slice(0, 10)}-den-${to.slice(0, 10)}.csv`;
  link.click();
  URL.revokeObjectURL(url);
}
