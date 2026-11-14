import type {
  CreateTaskRequest,
  PrivateFileUrlDto,
  SettableTaskStatus,
  TaskAssigneeDto,
  TaskAssigneeGroupsDto,
  TaskAssigneeSelection,
  TaskCommentDto,
  TaskDto,
  TaskProgressDto,
  TaskStatus,
  TaskSubmissionDto,
  TaskThreadDto,
  UpdateTaskRequest,
} from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

export interface TaskFilters {
  assigneeId: string;
  status: TaskStatus | "";
  // yyyy-mm-dd theo giờ địa phương
  dueFrom: string;
  dueTo: string;
}

export function listTasks(filters: TaskFilters) {
  const params = new URLSearchParams();
  if (filters.assigneeId) params.set("assigneeId", filters.assigneeId);
  if (filters.status) params.set("status", filters.status);
  if (filters.dueFrom) params.set("dueFrom", new Date(`${filters.dueFrom}T00:00:00`).toISOString());
  if (filters.dueTo) params.set("dueTo", new Date(`${filters.dueTo}T23:59:59`).toISOString());
  return api<TaskDto[]>(`/tasks?${params}`);
}

export function listAssignees() {
  return api<TaskAssigneeDto[]>("/tasks/assignees");
}

export function createTask(body: CreateTaskRequest) {
  return api<TaskDto>("/tasks", { method: "POST", body: JSON.stringify(body) });
}

export function updateTask(id: string, body: UpdateTaskRequest) {
  return api<TaskDto>(`/tasks/${id}`, { method: "PATCH", body: JSON.stringify(body) });
}

export function setTaskStatus(id: string, status: SettableTaskStatus, extra: { userId?: string; note?: string | null } = {}) {
  return api<TaskDto>(`/tasks/${id}/status`, { method: "PATCH", body: JSON.stringify({ status, ...extra }) });
}

export function deleteTask(id: string) {
  return api<void>(`/tasks/${id}`, { method: "DELETE" });
}

// ── Bước 37: giao nhiều người, tiến độ, trao đổi, nộp kết quả ──

export function getAssigneeGroups() {
  return api<TaskAssigneeGroupsDto>("/tasks/assignee-groups");
}

export function getTaskProgress(id: string) {
  return api<TaskProgressDto>(`/tasks/${id}/progress`);
}

export function addTaskAssignees(id: string, selection: TaskAssigneeSelection) {
  return api<TaskProgressDto>(`/tasks/${id}/assignees`, { method: "POST", body: JSON.stringify(selection) });
}

export function removeTaskAssignee(id: string, userId: string) {
  return api<TaskProgressDto>(`/tasks/${id}/assignees/${userId}`, { method: "DELETE" });
}

export function remindTask(id: string) {
  return api<{ reminded: number }>(`/tasks/${id}/remind`, { method: "POST" });
}

export function getTaskThread({ id, userId }: { id: string; userId?: string }) {
  return api<TaskThreadDto>(`/tasks/${id}/thread${userId ? `?userId=${userId}` : ""}`);
}

export function postTaskComment(id: string, body: string, userId?: string) {
  return api<TaskCommentDto>(`/tasks/${id}/comments`, { method: "POST", body: JSON.stringify({ body, userId }) });
}

export function submitTask(id: string, body: { content: string | null; fileIds: string[]; markDone: boolean }) {
  return api<TaskSubmissionDto>(`/tasks/${id}/submissions`, { method: "POST", body: JSON.stringify(body) });
}

export function taskFileUrl(id: string, fileId: string) {
  return api<PrivateFileUrlDto>(`/tasks/${id}/files/${fileId}/access`, { method: "POST" });
}
