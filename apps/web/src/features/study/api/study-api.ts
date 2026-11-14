import type { AssistReplyDto, AssistTurn, StudyStatusDto } from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

export const getStudyStatus = () => api<StudyStatusDto>("/study/status");

export const askStudy = (message: string, history: AssistTurn[]) =>
  api<AssistReplyDto>("/study/ask", { method: "POST", body: JSON.stringify({ message, history }) });
