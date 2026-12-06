import type {
  MyReportCardDto,
  MyReportCardsDto,
  ReportCardDto,
  ReportClassDto,
  ReportEntryInput,
  ReportPeriodDto,
  ReportPeriodKind,
  ReportPeriodListDto,
  ReportProgressDto,
  ReportRelation,
  ReportSendResultDto,
} from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const qs = (params: Record<string, string | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) p.set(k, v);
  const s = p.toString();
  return s ? `?${s}` : "";
};

export interface PeriodInput {
  semesterId: string;
  name: string;
  kind: ReportPeriodKind;
  fromDate: string;
  toDate: string;
  sendDeadline?: string | null;
  note?: string | null;
}

// ── Đợt báo điểm ──
export const listReportPeriods = (schoolYearId = "") => api<ReportPeriodListDto>(`/report-periods${qs({ schoolYearId })}`);
export const createReportPeriod = (body: PeriodInput) => api<ReportPeriodDto>("/report-periods", json("POST", body));
export const updateReportPeriod = (id: string, body: Partial<Omit<PeriodInput, "semesterId" | "kind">>) => api<ReportPeriodDto>(`/report-periods/${id}`, json("PATCH", body));
export const deleteReportPeriod = (id: string) => api<void>(`/report-periods/${id}`, json("DELETE"));
export const getReportProgress = (id: string) => api<ReportProgressDto>(`/report-periods/${id}/progress`);

// ── Lớp ──
export const getReportClass = ({ periodId, classId }: { periodId: string; classId: string }) => api<ReportClassDto>(`/report-periods/${periodId}/classes/${classId}`);
export const saveReportEntries = (periodId: string, classId: string, entries: ReportEntryInput[]) =>
  api<ReportClassDto>(`/report-periods/${periodId}/classes/${classId}/entries`, json("PUT", { entries }));
export const sendReportCards = (periodId: string, classId: string, studentIds?: string[]) =>
  api<ReportSendResultDto>(`/report-periods/${periodId}/classes/${classId}/send`, json("POST", studentIds ? { studentIds } : {}));
export const getClassReportCards = (periodId: string, classId: string) => api<ReportCardDto[]>(`/report-periods/${periodId}/classes/${classId}/cards`);
export const remindReportCards = (periodId: string, classId: string) => api<{ reminded: number }>(`/report-periods/${periodId}/classes/${classId}/remind`, json("POST"));

// ── Học sinh / cha mẹ ──
export const listMyReportCards = (schoolYearId = "") => api<MyReportCardsDto>(`/report-cards/me${qs({ schoolYearId })}`);
export const getMyReportCard = (periodId: string) => api<MyReportCardDto>(`/report-cards/me/${periodId}`);
export const ackMyReportCard = (periodId: string, body: { relation: ReportRelation; comment: string | null; version: number }) =>
  api<MyReportCardDto>(`/report-cards/me/${periodId}/ack`, json("POST", body));
