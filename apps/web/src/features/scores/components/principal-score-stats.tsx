"use client";

import { formatScore, SCORE_BUCKETS, type ScoreStatGroupDto } from "@pvh/shared";
import { useState } from "react";
import { errorText, useData } from "@/shared/lib/use-data";
import {
  downloadClassSummary,
  downloadGradebook,
  getClassSummary,
  getGradebook,
  getScoreContext,
  getScoreStats,
  getStudentReport,
} from "../api/scores-api";
import { PastYearNote, YearPicker } from "./year-picker";
import { ScoreDistribution } from "./score-distribution";
import { ClassSummaryTable, GradebookTable, StudentReportView } from "./score-views";
import { Button, EmptyState, errorClass, Select, Skeleton, Table, ErrorState } from "@/shared/ui";

const loadStats = (key: string) => {
  const [semesterId, grade] = key.split(":");
  return semesterId ? getScoreStats({ semesterId, gradeLevel: grade ? Number(grade) : "" }) : Promise.resolve(null);
};
const loadGradebook = (key: string) => {
  if (!key) return Promise.resolve(null);
  const [classId, subjectId, semesterId] = key.split(":") as [string, string, string];
  return getGradebook({ classId, subjectId, semesterId });
};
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

const pct = (n: number, total: number) => (total ? `${(Math.round((n / total) * 1000) / 10).toLocaleString("vi-VN")}%` : "–");

// Bảng thống kê: mỗi dòng một nhóm (lớp–môn, môn–khối, lớp, khối) với số HS có ĐTB, ĐTB nhóm, tỉ lệ dưới 5 và phổ điểm.
function StatsTable({ id, title, rows, onRow }: { id?: string; title: string; rows: ScoreStatGroupDto[]; onRow?: (row: ScoreStatGroupDto) => void }) {
  if (rows.length === 0) return null;
  return (
    <section id={id} className="space-y-2" aria-label={title}>
      <h3 className="font-semibold">{title}</h3>
      <Table stickyFirstColumn>
        <thead className="border-b border-border">
          <tr>
            <th className="px-2 py-2">Nhóm</th>
            <th className="px-2 py-2 text-right">Số HS có ĐTB</th>
            <th className="px-2 py-2 text-right">ĐTB</th>
            <th className="px-2 py-2 text-right">Dưới 5</th>
            {SCORE_BUCKETS.map((b) => (
              <th key={b.label} className="whitespace-nowrap px-2 py-2 text-right">
                {b.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.key} className="border-b border-border">
              <td className="whitespace-nowrap px-2 py-1.5">
                {onRow ? (
                  <Button size="sm" variant="ghost" onClick={() => onRow(r)}>
                    {r.label}
                  </Button>
                ) : (
                  r.label
                )}
              </td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">
                {r.averaged}
                {r.provisional > 0 && <span className="ml-1 text-xs text-muted">({r.provisional} tạm tính)</span>}
              </td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">{r.mean === null ? "–" : formatScore(r.mean)}</td>
              <td className="whitespace-nowrap px-2 py-1.5 text-right">
                {r.below5} <span className="text-xs text-muted">({pct(r.below5, r.averaged)})</span>
              </td>
              {r.buckets.map((n, i) => (
                <td key={SCORE_BUCKETS[i]!.label} className="whitespace-nowrap px-2 py-1.5 text-right">
                  {n} <span className="text-xs text-muted">({pct(n, r.averaged)})</span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </Table>
    </section>
  );
}

// Cổng BGH: thống kê toàn trường theo điểm đã công bố (phổ điểm, tỉ lệ dưới 5, so sánh lớp/môn/khối), bấm một nhóm để
// xem sổ điểm lớp–môn hoặc bảng điểm lớp, bấm tên học sinh để xem kết quả học tập. Có xuất Excel.
export function PrincipalScoreStats() {
  const [yearId, setYearId] = useState("");
  const ctx = useData(getScoreContext, yearId);
  const [semesterId, setSemesterId] = useState<string | null>(null);
  const [grade, setGrade] = useState<number | "">("");
  const [gradebookKey, setGradebookKey] = useState("");
  const [classId, setClassId] = useState("");
  const [studentId, setStudentId] = useState("");
  const [error, setError] = useState<string | null>(null);

  const semester = semesterId ?? ctx.data?.currentSemesterId ?? "";
  const stats = useData(loadStats, `${semester}:${grade}`);
  const gradebook = useData(loadGradebook, gradebookKey);
  const summary = useData(loadSummary, classId ? `${classId}:${semester}` : "");
  const report = useData(loadReport, studentId ? `${studentId}:${ctx.data?.schoolYearId ?? ""}` : "");

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    }
  }

  if (ctx.error) return <ErrorState message={ctx.error} onRetry={ctx.reload} />;
  if (!ctx.data) return <Skeleton />;
  if (!ctx.data.schoolYearId) return <EmptyState>Chưa có năm học hiện hành.</EmptyState>;

  const openClass = (id: string) => (setClassId(id), setGradebookKey(""), setStudentId(""));
  return (
    <div className="space-y-6">
      <PastYearNote closed={ctx.data.yearClosed} yearName={ctx.data.schoolYearName} />
      <div className="flex flex-wrap items-end gap-3">
        <YearPicker
          years={ctx.data.years}
          value={yearId}
          onChange={(y) => (setYearId(y), setSemesterId(null), setGradebookKey(""), setClassId(""), setStudentId(""))}
        />
        <label className="space-y-1 text-sm">
          <span>Học kỳ</span>
          <Select
            value={semester}
            onChange={(e) => (setSemesterId(e.target.value), setGradebookKey(""), setClassId(""), setStudentId(""))}
            className="w-auto"
          >
            {ctx.data.semesters.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} – {ctx.data!.schoolYearName}
              </option>
            ))}
          </Select>
        </label>
        <label className="space-y-1 text-sm">
          <span>Khối</span>
          <Select value={grade} onChange={(e) => setGrade(e.target.value ? Number(e.target.value) : "")} className="w-auto">
            <option value="">Tất cả</option>
            {[10, 11, 12].map((g) => (
              <option key={g} value={g}>
                Khối {g}
              </option>
            ))}
          </Select>
        </label>
      </div>
      <p className="max-w-3xl text-sm text-muted">
        Thống kê chỉ dùng điểm đã công bố, tính theo ĐTB môn học kỳ của từng học sinh. Bấm vào một dòng để xem chi tiết.
      </p>
      {/* Quy ước đếm học sinh (bước 33) do API trả về, để trang và số liệu luôn khớp nhau. */}
      {stats.data && <p className="max-w-3xl text-sm text-muted">{stats.data.note}</p>}
      {error && <p className={errorClass}>{error}</p>}
      {stats.error && <ErrorState message={stats.error} onRetry={stats.reload} />}

      {stats.data &&
        (stats.data.byClassSubject.length === 0 ? (
          <EmptyState>Chưa có điểm nào được công bố trong học kỳ này.</EmptyState>
        ) : (
          <div className="space-y-6">
            <ScoreDistribution groups={stats.data.byGrade} tableId="thong-ke-theo-khoi" />
            <StatsTable id="thong-ke-theo-khoi" title="Theo khối" rows={stats.data.byGrade} />
            <StatsTable title="Theo môn trong từng khối" rows={stats.data.bySubject} />
            <StatsTable title="Theo lớp (gộp mọi môn)" rows={stats.data.byClass} onRow={(r) => r.classId && openClass(r.classId)} />
            <StatsTable
              title="Theo lớp – môn"
              rows={stats.data.byClassSubject}
              onRow={(r) => (setGradebookKey(`${r.classId}:${r.subjectId}:${semester}`), setClassId(""), setStudentId(""))}
            />
          </div>
        ))}

      {gradebook.error && <ErrorState message={gradebook.error} onRetry={gradebook.reload} />}
      {gradebookKey && gradebook.data && (
        <section className="space-y-2 rounded-xl border border-border p-3" aria-label="Sổ điểm lớp – môn">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => setGradebookKey("")}>
              Đóng
            </Button>
            <Button
              
              variant="secondary" size="sm"
              onClick={() => void run(() => downloadGradebook({ classId: gradebook.data!.classId, subjectId: gradebook.data!.subjectId, semesterId: semester }))}
            >
              Xuất Excel
            </Button>
          </div>
          <GradebookTable g={gradebook.data} />
        </section>
      )}

      {summary.error && <ErrorState message={summary.error} onRetry={summary.reload} />}
      {classId && summary.data && (
        <section className="space-y-2 rounded-xl border border-border p-3" aria-label="Bảng điểm lớp">
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" size="sm" onClick={() => (setClassId(""), setStudentId(""))}>
              Đóng
            </Button>
            <Button variant="secondary" size="sm" onClick={() => void run(() => downloadClassSummary(classId, semester))}>
              Xuất Excel
            </Button>
          </div>
          <ClassSummaryTable s={summary.data} onStudent={setStudentId} />
        </section>
      )}

      {studentId && (
        <section className="space-y-2 rounded-xl border border-border p-3" aria-label="Kết quả học tập của học sinh">
          <Button variant="secondary" size="sm" onClick={() => setStudentId("")}>
            Đóng chi tiết học sinh
          </Button>
          {report.error && <ErrorState message={report.error} onRetry={report.reload} />}
          {report.data && <StudentReportView report={report.data} />}
        </section>
      )}
    </div>
  );
}
