"use client";

import {
  ASSESSMENT_CLASS_STATUS_NAMES,
  ASSESSMENT_TYPE_NAMES,
  formatScore,
  SCORE_STATUS_NAMES,
  SCORE_VERDICT_NAMES,
  type ClassSummaryDto,
  type GradebookCellDto,
  type GradebookDto,
  type ScoreAverageDto,
  type StudentReportDto,
  type StudentScoreEntryDto,
  type SubjectVerdictDto,
} from "@pvh/shared";
import { formatDate, formatDateTime } from "@/shared/lib/format";
import { buttonStyles, EmptyState, Table } from "@/shared/ui";
import { RosterMark } from "./roster-mark";

// Nút nhỏ dùng chung của các trang điểm (giữ tên cũ cho các file đang nhập hằng này).
export const smallButton = buttonStyles({ variant: "secondary", size: "sm" });
// `relative`: chữ ẩn cho trình đọc màn hình (sr-only, định vị tuyệt đối) nằm trong khung cuộn, không làm trang tràn ngang.
const th = "whitespace-nowrap px-2 py-2 font-medium";
const td = "whitespace-nowrap px-2 py-1.5";

// Điểm trung bình: "tạm tính" khi còn thiếu cột bắt buộc (lý do hiện khi rê chuột và cho trình đọc màn hình).
export function AverageCell({ average }: { average: ScoreAverageDto | null }) {
  if (!average || average.value === null) {
    return <span className="text-muted" title={average?.missing.join("; ")}>–</span>;
  }
  return (
    <span title={average.missing.join("; ") || undefined}>
      <strong>{formatScore(average.value)}</strong>
      {average.provisional && <span className="ml-1 text-xs text-warning">(tạm tính)</span>}
      {average.provisional && <span className="sr-only">: {average.missing.join("; ")}</span>}
    </span>
  );
}

// Kết quả học kỳ của môn đánh giá bằng nhận xét: Đạt/Chưa đạt, hoặc "chưa đủ" kèm lần đánh giá còn thiếu.
export function VerdictCell({ verdict }: { verdict: SubjectVerdictDto | null }) {
  if (!verdict || verdict.value === null) {
    return (
      <span className="text-muted" title={verdict?.missing.join("; ") || undefined}>
        {verdict?.provisional ? "Chưa đủ" : "–"}
        {verdict?.provisional && <span className="sr-only">: {verdict.missing.join("; ")}</span>}
      </span>
    );
  }
  return <strong className={verdict.value === "FAIL" ? "text-danger" : undefined}>{SCORE_VERDICT_NAMES[verdict.value]}</strong>;
}

function cellText(c: Pick<GradebookCellDto, "status" | "value" | "verdict">): string {
  if (c.status === "GRADED") return c.verdict ? SCORE_VERDICT_NAMES[c.verdict] : formatScore(c.value);
  if (c.status) return SCORE_STATUS_NAMES[c.status];
  return "";
}

const entryText = (e: StudentScoreEntryDto) => cellText(e);

// Sổ điểm một lớp–môn–học kỳ: cột là các đợt thi (kèm mã), dòng là học sinh, cột cuối là ĐTB môn (môn đánh giá bằng
// nhận xét: kết quả học kỳ Đạt/Chưa đạt).
// onCell: giáo viên bấm ô đã khoá để gửi đề nghị điều chỉnh.
export function GradebookTable({
  g,
  onCell,
}: {
  g: GradebookDto;
  onCell?: (row: GradebookDto["rows"][number], columnIndex: number) => void;
}) {
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <strong>{g.subjectName}</strong> · lớp {g.className} · {g.semesterName} – {g.schoolYearName}
        {g.teacherName && ` · giáo viên: ${g.teacherName}`}
        {g.gradingType === "COMMENT"
          ? ` · đánh giá bằng nhận xét, cần ${g.requiredRegular} lần đánh giá thường xuyên`
          : `${g.periodsPerWeek !== null ? ` · ${g.periodsPerWeek} tiết/tuần` : ""} · cần tối thiểu ${g.requiredRegular} điểm thường xuyên`}
        {g.semesterLocked && <span className="ml-2 text-danger">· Học kỳ đã khoá sổ</span>}
      </p>
      {/* Bước 53: nhắc số cột thường xuyên theo TT22 (chỉ cảnh báo, không chặn nhập hay tính ĐTB). */}
      <p className={`text-sm ${g.regularGap.missing > 0 ? "font-medium text-warning" : "text-muted"}`}>
        {g.regularGap.text}
        {g.regularGap.missing > 0 && ` – còn thiếu ${g.regularGap.missing} cột`}
      </p>
      {g.publishedOnly && <p className="text-sm text-muted">Chỉ hiện điểm đã được giáo viên công bố.</p>}
      {(g.columns.some((c) => c.fromClassName) || g.rows.some((r) => r.mark)) && (
        <p className="text-sm text-muted">
          Điểm đi theo học sinh: cột “từ lớp …” là đợt của lớp cũ của học sinh chuyển đến (chỉ xem ở đây). Học sinh đã nghỉ hoặc đã
          chuyển lớp vẫn hiện (chữ mờ) để giữ lịch sử, nhưng không tính vào sĩ số và thống kê của lớp.
        </p>
      )}
      {g.columns.length === 0 ? (
        <EmptyState>Chưa có đợt kiểm tra nào{g.publishedOnly ? " được công bố" : ""}.</EmptyState>
      ) : (
        <Table stickyFirstColumn>
          <thead className="border-b border-border">
            <tr>
              <th className={th}>STT</th>
              <th className={th}>Mã HS</th>
              <th className={th}>Họ và tên</th>
              {g.columns.map((c) => (
                <th key={c.assessmentId} className={`${th} text-center`} title={`${c.code} · ${formatDate(c.testDate)}`}>
                  <span className="block">{ASSESSMENT_TYPE_NAMES[c.type]}</span>
                  <span className={`block font-mono text-xs font-normal text-muted ${c.cancelled ? "line-through" : ""}`}>{c.code}</span>
                  <span className="block text-xs font-normal text-muted">
                    {c.cancelled ? <strong className="text-danger">Đã huỷ</strong> : ASSESSMENT_CLASS_STATUS_NAMES[c.status]}
                    {!c.cancelled && c.locked ? " · đã khoá" : ""}
                  </span>
                  {c.cancelled && <span className="block text-xs font-normal text-muted">không tính ĐTB{c.cancelReason ? ` · ${c.cancelReason}` : ""}</span>}
                  {c.fromClassName && <span className="block text-xs font-normal text-muted">từ lớp {c.fromClassName}</span>}
                </th>
              ))}
              <th className={`${th} text-center`}>{g.gradingType === "COMMENT" ? "Kết quả học kỳ" : "ĐTB môn"}</th>
            </tr>
          </thead>
          <tbody>
            {g.rows.map((r, i) => (
              <tr key={r.studentId} className={`border-b border-border ${r.mark ? "text-muted" : ""}`}>
                <td className={td}>{i + 1}</td>
                <td className={`${td} font-mono`}>{r.studentCode}</td>
                <td className={td}>
                  {r.fullName}
                  <RosterMark mark={r.mark} />
                </td>
                {r.cells.map((c, ci) => {
                  const col = g.columns[ci]!;
                  // Điểm nhập ở lớp khác chỉ điều chỉnh được từ sổ điểm của lớp đó.
                  const clickable = !!onCell && col.locked && !col.cancelled && c.status !== "EXEMPT" && !col.fromClassName && !c.enteredInClassName;
                  const label = cellText(c);
                  return (
                    <td key={col.assessmentId} className={`${td} text-center ${col.cancelled ? "text-muted line-through" : ""}`} title={c.note ?? undefined}>
                      {clickable ? (
                        <button
                          type="button"
                          className="min-w-10 rounded-lg px-1 underline decoration-dotted underline-offset-2 hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                          onClick={() => onCell(r, ci)}
                          aria-label={`Đề nghị điều chỉnh điểm ${r.fullName}, đợt ${col.code}`}
                        >
                          {label || "–"}
                        </button>
                      ) : (
                        label
                      )}
                      {c.enteredInClassName && <span className="block text-xs text-muted">lớp {c.enteredInClassName}</span>}
                      {c.pendingAdjustmentId && (
                        <span className="ml-1 text-xs text-warning" title="Có đề nghị điều chỉnh đang chờ duyệt">
                          ⏳
                        </span>
                      )}
                    </td>
                  );
                })}
                <td className={`${td} text-center`}>
                  {g.gradingType === "COMMENT" ? <VerdictCell verdict={r.verdict} /> : <AverageCell average={r.average} />}
                </td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="max-w-3xl text-xs text-muted">{g.formulaNote}</p>
    </div>
  );
}

// Bảng ĐTB mọi môn của một lớp (chỉ điểm đã công bố). onStudent: xem chi tiết điểm của một học sinh.
export function ClassSummaryTable({ s, onStudent }: { s: ClassSummaryDto; onStudent?: (studentId: string) => void }) {
  return (
    <div className="space-y-2">
      <p className="text-sm">
        Lớp <strong>{s.className}</strong> · {s.periodName} – {s.schoolYearName} · chỉ điểm đã công bố
      </p>
      {s.subjects.length === 0 ? (
        <EmptyState>Lớp chưa có môn nào có điểm.</EmptyState>
      ) : (
        <Table stickyFirstColumn>
          <thead className="border-b border-border">
            <tr>
              <th className={th}>STT</th>
              <th className={th}>Mã HS</th>
              <th className={th}>Họ và tên</th>
              {s.subjects.map((sub) => (
                <th key={sub.id} className={`${th} text-center`}>
                  {sub.name}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {s.rows.map((r, i) => (
              <tr key={r.studentId} className={`border-b border-border ${r.mark ? "text-muted" : ""}`}>
                <td className={td}>{i + 1}</td>
                <td className={`${td} font-mono`}>{r.studentCode}</td>
                <td className={td}>
                  {onStudent ? (
                    <button
                      type="button"
                      className="rounded text-left font-medium text-primary underline-offset-2 hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                      onClick={() => onStudent(r.studentId)}
                    >
                      {r.fullName}
                    </button>
                  ) : (
                    r.fullName
                  )}
                  <RosterMark mark={r.mark} />
                </td>
                {r.averages.map((a, ai) => (
                  <td key={s.subjects[ai]!.id} className={`${td} text-center`}>
                    {s.subjects[ai]!.gradingType === "COMMENT" ? <VerdictCell verdict={r.verdicts[ai] ?? null} /> : <AverageCell average={a} />}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      )}
      <p className="max-w-3xl text-xs text-muted">{s.formulaNote}</p>
    </div>
  );
}

// Kết quả học tập của một học sinh trong năm học: từng học kỳ, từng môn (các cột điểm kèm mã đợt thi) và ĐTB.
export function StudentReportView({ report }: { report: StudentReportDto }) {
  const hasAny = report.semesters.some((s) => s.subjects.some((sub) => sub.entries.length > 0));
  return (
    <div className="space-y-5">
      <p className="text-sm">
        <strong>{report.fullName}</strong>
        {report.studentCode && <> · mã HS <span className="font-mono">{report.studentCode}</span></>}
        {report.className && <> · lớp {report.className}</>}
        {report.schoolYearName && <> · năm học {report.schoolYearName}</>}
      </p>
      {!report.publishedOnly && <p className="text-sm text-muted">Gồm cả điểm chưa công bố (đánh dấu &quot;nháp&quot;).</p>}
      {!hasAny && <EmptyState>Chưa có điểm nào{report.publishedOnly ? " được công bố" : ""}.</EmptyState>}

      {report.semesters.map((sem) => (
        <section key={sem.semesterId} className="space-y-2" aria-label={sem.semesterName}>
          <h2 className="text-lg font-semibold">{sem.semesterName}</h2>
          <Table stickyFirstColumn>
            <thead className="border-b border-border">
              <tr>
                <th className={th}>Môn</th>
                <th className={th}>Các cột điểm</th>
                <th className={`${th} text-center`}>ĐTB / kết quả</th>
              </tr>
            </thead>
            <tbody>
              {sem.subjects.map((sub) => (
                <tr key={sub.subjectId} className="border-b border-border align-top">
                  <td className={td}>{sub.subjectName}</td>
                  <td className="px-2 py-1.5">
                    {sub.entries.length === 0 ? (
                      <span className="text-muted">{sub.gradingType === "COMMENT" ? "Chưa có kết quả đánh giá" : "Chưa có điểm"}</span>
                    ) : (
                      <ul className="flex flex-wrap gap-2">
                        {sub.entries.map((e) => (
                          <li
                            key={e.assessmentId}
                            className="rounded-xl border border-border px-2 py-0.5"
                            title={`${e.code} · ${formatDate(e.testDate)}${e.note ? ` · ${e.note}` : ""}`}
                          >
                            <span className="text-xs text-muted">{ASSESSMENT_TYPE_NAMES[e.type]}: </span>
                            <strong>{entryText(e)}</strong>
                            <span className="ml-1 font-mono text-xs text-muted">{e.code}</span>
                            {!e.published && <span className="ml-1 text-xs text-warning">(nháp)</span>}
                            {e.editedAt && <span className="ml-1 text-xs text-muted">· đã sửa lúc {formatDateTime(e.editedAt)}</span>}
                          </li>
                        ))}
                      </ul>
                    )}
                  </td>
                  <td className={`${td} text-center`}>
                    {sub.gradingType === "SCORE" ? <AverageCell average={sub.average} /> : <VerdictCell verdict={sub.verdict} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </Table>
        </section>
      ))}

      {report.year.length > 0 && (
        <section className="space-y-2" aria-label="Cả năm">
          <h2 className="text-lg font-semibold">Cả năm</h2>
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {report.year.map((y) => (
              <li key={y.subjectId} className="flex justify-between gap-3 rounded-xl border border-border px-3 py-2 text-sm">
                <span>{y.subjectName}</span>
                {y.gradingType === "COMMENT" ? <VerdictCell verdict={y.verdict} /> : <AverageCell average={y.average} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <p className="max-w-3xl text-xs text-muted">{report.formulaNote}</p>
    </div>
  );
}

export const deadlineText = (iso: string | null) => (iso ? formatDateTime(iso) : "không có");
