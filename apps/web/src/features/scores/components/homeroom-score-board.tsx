"use client";

import { useState } from "react";
import { errorText, useData } from "@/shared/lib/use-data";
import { downloadClassSummary, getClassSummary, getScoreContext, getStudentReport } from "../api/scores-api";
import { ClassSummaryTable, StudentReportView } from "./score-views";
import { PastYearNote, YearPicker } from "./year-picker";
import { Alert, Button, DataState, EmptyState, Select } from "@/shared/ui";

// Loader nhận khoá dạng chuỗi (ổn định cho useData); khoá rỗng = chưa chọn.
const loadSummary = (key: string) => {
  if (!key) return Promise.resolve(null);
  const [classId, semesterId = ""] = key.split(":") as [string, string?];
  return getClassSummary({ classId, semesterId });
};
// Khoá "học sinh:năm học" (năm rỗng = năm hiện hành).
const loadReport = (key: string) => {
  const [studentId = "", schoolYearId = ""] = key.split(":");
  return studentId ? getStudentReport(studentId, schoolYearId) : Promise.resolve(null);
};

// Bảng điểm lớp chủ nhiệm (chỉ điểm đã công bố, có ĐTB), xem chi tiết từng học sinh, xuất Excel. Nằm ở trang
// "Lớp chủ nhiệm" (trước đây ở Sổ điểm); quyền vẫn do API kiểm tra (isHomeroomOf + score:enter).
export function HomeroomScoreBoard() {
  const [yearId, setYearId] = useState("");
  const ctx = useData(getScoreContext, yearId);
  const [homeroomClass, setHomeroomClass] = useState<string | null>(null);
  const [period, setPeriod] = useState<string | null>(null);
  const [studentId, setStudentId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const homeroomId = homeroomClass ?? ctx.data?.homeroomClasses[0]?.id ?? "";
  const summaryPeriod = period ?? ctx.data?.currentSemesterId ?? "";
  const summary = useData(loadSummary, homeroomId ? `${homeroomId}:${summaryPeriod}` : "");
  const report = useData(loadReport, studentId ? `${studentId}:${ctx.data?.schoolYearId ?? ""}` : "");

  async function exportExcel() {
    setError(null);
    try {
      await downloadClassSummary(homeroomId, summaryPeriod);
    } catch (err) {
      setError(errorText(err));
    }
  }

  return (
    <DataState loading={!ctx.data} error={ctx.error} onRetry={ctx.reload} hasData={!!ctx.data}>
      {ctx.data && (
        <div className="mb-4 space-y-3">
          <YearPicker years={ctx.data.years} value={yearId} onChange={(y) => (setYearId(y), setHomeroomClass(null), setPeriod(null), setStudentId(""))} />
          <PastYearNote closed={ctx.data.yearClosed} yearName={ctx.data.schoolYearName} />
        </div>
      )}
      {ctx.data && ctx.data.homeroomClasses.length === 0 ? (
        <EmptyState title="Bạn không chủ nhiệm lớp nào trong năm học này">Bảng điểm lớp chủ nhiệm chỉ hiện với giáo viên chủ nhiệm.</EmptyState>
      ) : (
        ctx.data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              {ctx.data.homeroomClasses.length > 1 && (
                <label className="space-y-1.5 text-sm font-medium">
                  <span className="block">Lớp</span>
                  <Select value={homeroomId} onChange={(e) => (setHomeroomClass(e.target.value), setStudentId(""))} className="w-auto">
                    {ctx.data.homeroomClasses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              <label className="space-y-1.5 text-sm font-medium">
                <span className="block">Kỳ</span>
                <Select value={summaryPeriod} onChange={(e) => setPeriod(e.target.value)} className="w-auto">
                  {ctx.data.semesters.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  <option value="">Cả năm</option>
                </Select>
              </label>
              {summary.data && (
                <Button variant="secondary" onClick={() => void exportExcel()}>
                  Xuất Excel
                </Button>
              )}
            </div>
            <p className="text-sm text-muted">Chỉ gồm điểm đã công bố. Bấm tên học sinh để xem kết quả chi tiết.</p>
            {error && <Alert tone="danger">{error}</Alert>}
            <DataState loading={!summary.data && !summary.error} error={summary.error} onRetry={summary.reload} skeleton="table" hasData={!!summary.data}>
              {summary.data && <ClassSummaryTable s={summary.data} onStudent={setStudentId} />}
            </DataState>
            {studentId && (
              <div className="space-y-3 rounded-2xl border border-border bg-surface p-4">
                <Button variant="secondary" size="sm" onClick={() => setStudentId("")}>
                  Đóng chi tiết
                </Button>
                {report.error && <Alert tone="danger">{report.error}</Alert>}
                {report.data && <StudentReportView report={report.data} />}
              </div>
            )}
          </div>
        )
      )}
    </DataState>
  );
}
