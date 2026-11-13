import type {
  RolloverCheckDto,
  RolloverDraftDto,
  RolloverPendingDto,
  RolloverPlaceInput,
  RolloverPlanInput,
  RolloverPreviewDto,
  RolloverStatusDto,
} from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

// Kết thúc năm học và chuyển sang năm mới (bước 35).
export const getRolloverStatus = () => api<RolloverStatusDto>("/rollover/status");
export const getRolloverCheck = () => api<RolloverCheckDto>("/rollover/check");
export const getRolloverDraft = () => api<RolloverDraftDto>("/rollover/draft");
export const previewRollover = (plan: RolloverPlanInput) => api<RolloverPreviewDto>("/rollover/preview", json("POST", plan));
export const runRollover = (plan: RolloverPlanInput) => api<RolloverStatusDto>("/rollover", json("POST", plan));
export const undoRollover = (id: string) => api<RolloverStatusDto>(`/rollover/${id}/undo`, json("POST"));
export const getPendingPlacement = () => api<RolloverPendingDto>("/rollover/pending");
export const placePending = (body: RolloverPlaceInput) => api<{ placed: number; graduated: number }>("/rollover/pending/place", json("POST", body));
