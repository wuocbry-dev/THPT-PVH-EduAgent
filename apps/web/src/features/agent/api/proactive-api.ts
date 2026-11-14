import type {
  BriefPreferenceDto,
  BriefPreviewDto,
  DeliveryChannel,
  RoutineDto,
  RoutineListDto,
  RoutineRunResultDto,
  TaskDigestPreferenceDto,
} from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

// Bước 38: bản tin sáng và tác vụ định kỳ của chính mình.
export function getBriefPreference() {
  return api<BriefPreferenceDto>("/agent/brief");
}

export function saveBriefPreference(input: { enabled: boolean; time: string; channel: DeliveryChannel }) {
  return api<BriefPreferenceDto>("/agent/brief", { method: "PUT", body: JSON.stringify(input) });
}

export function getBriefPreview() {
  return api<BriefPreviewDto>("/agent/brief/preview");
}

export function listRoutines() {
  return api<RoutineListDto>("/agent/routines");
}

export function setRoutineEnabled(id: string, enabled: boolean) {
  return api<RoutineDto>(`/agent/routines/${id}`, { method: "PATCH", body: JSON.stringify({ enabled }) });
}

export function deleteRoutine(id: string) {
  return api<void>(`/agent/routines/${id}`, { method: "DELETE" });
}

export function runRoutineNow(id: string) {
  return api<RoutineRunResultDto>(`/agent/routines/${id}/run`, { method: "POST" });
}

// Bước 39: bản tin việc hằng tuần cho người giao việc.
export function getTaskDigestPreference() {
  return api<TaskDigestPreferenceDto>("/agent/task-digest");
}

export function saveTaskDigestPreference(input: { enabled: boolean; channel: DeliveryChannel }) {
  return api<TaskDigestPreferenceDto>("/agent/task-digest", { method: "PUT", body: JSON.stringify(input) });
}
