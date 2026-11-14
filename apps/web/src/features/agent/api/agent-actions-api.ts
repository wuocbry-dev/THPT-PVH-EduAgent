import type { AgentActionDto } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

// A08 – hành động nhạy cảm của agent đang chờ người dùng xác nhận.
export function listPendingActions() {
  return api<AgentActionDto[]>("/agent/actions");
}

// Bước 39: kế hoạch nhiều bước gửi kèm các bước được chọn lúc bấm "Thực hiện".
export function confirmAction(id: string, selected?: number[]) {
  return api<AgentActionDto>(`/agent/actions/${id}/confirm`, {
    method: "POST",
    body: JSON.stringify(selected ? { selected } : {}),
  });
}

export function cancelAction(id: string) {
  return api<AgentActionDto>(`/agent/actions/${id}/cancel`, { method: "POST" });
}
