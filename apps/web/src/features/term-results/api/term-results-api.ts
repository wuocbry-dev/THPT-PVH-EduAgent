import type {
  ClassTermResultsDto,
  ConductEntryInput,
  ConductSaveResultDto,
  ConductSheetDto,
  MyTermResultsDto,
  ScoreContextDto,
  ScoreVerdict,
  TermActionResultDto,
  TermStudentResultDto,
  TermSummaryDto,
} from "@pvh/shared";
import { api, apiFetch, parseResponse } from "@/shared/lib/api-client";

const json = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });

const qs = (params: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};

// Năm học, học kỳ, lớp chủ nhiệm của người đang xem (dùng chung API ngữ cảnh của trang điểm).
export const getTermContext = (schoolYearId: string = "") => api<ScoreContextDto>(`/scores/context${qs({ schoolYearId })}`);

// ───────────── Rèn luyện (chủ nhiệm) ─────────────

export const getConduct = ({ classId, semesterId }: { classId: string; semesterId: string }) =>
  api<ConductSheetDto>(`/conduct/classes/${classId}${qs({ semesterId })}`);

export const saveConduct = (classId: string, semesterId: string, entries: ConductEntryInput[]) =>
  api<ConductSaveResultDto>(`/conduct/classes/${classId}`, json("PUT", { semesterId, entries }));

export const reopenConduct = (classId: string, body: { semesterId: string; reason: string; days: number }) =>
  api<ConductSheetDto>(`/conduct/classes/${classId}/reopen`, json("POST", body));

// ───────────── Tổng kết ─────────────

// semesterId rỗng = cả năm.
export const getClassTerm = ({ classId, semesterId }: { classId: string; semesterId: string }) =>
  api<ClassTermResultsDto>(`/term-results/classes/${classId}${qs({ semesterId })}`);

export const getMyTerm = (schoolYearId: string = "") => api<MyTermResultsDto>(`/term-results/me${qs({ schoolYearId })}`);

export const getTermSummary = ({ schoolYearId, semesterId, gradeLevel }: { schoolYearId: string; semesterId: string; gradeLevel: number | "" }) =>
  api<TermSummaryDto>(`/term-results/summary${qs({ schoolYearId, semesterId, gradeLevel: gradeLevel || undefined })}`);

export const finalizeTerm = (body: { semesterId: string | null; gradeLevel?: number; classId?: string }) =>
  api<TermActionResultDto>("/term-results/finalize", json("POST", body));

export const publishTerm = (body: { semesterId: string | null; gradeLevel?: number; classId?: string }) =>
  api<TermActionResultDto>("/term-results/publish", json("POST", body));

export const saveSummer = (
  studentId: string,
  body: { retest: { subjectId: string; value: string }[] | null; summer: ScoreVerdict | null; reason?: string },
) => api<TermStudentResultDto>(`/term-results/students/${studentId}/summer`, json("PUT", body));

// Tải file về máy (cần cookie đăng nhập nên không dùng liên kết thường).
async function download(path: string, filename: string): Promise<void> {
  const res = await apiFetch(path);
  if (!res.ok) await parseResponse<never>(res);
  const url = URL.createObjectURL(await res.blob());
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export const downloadClassTerm = (classId: string, semesterId: string) =>
  download(`/term-results/classes/${classId}/export${qs({ semesterId })}`, `tong-ket-lop-${classId}.xlsx`);

export const downloadTermSummary = (schoolYearId: string, semesterId: string, gradeLevel: number | "") =>
  download(`/term-results/summary/export${qs({ schoolYearId, semesterId, gradeLevel: gradeLevel || undefined })}`, "tong-ket.xlsx");
