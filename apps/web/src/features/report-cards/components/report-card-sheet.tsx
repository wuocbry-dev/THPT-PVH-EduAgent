import {
  formatScore,
  RANKING_NOTE,
  REPORT_ACK_SOURCE,
  REPORT_PERIOD_KIND_NAMES,
  REPORT_PROVISIONAL_NOTE,
  REPORT_RELATION_NAMES,
  RESULT_LEVEL_NAMES,
  SCORE_VERDICT_SHORT,
  type ReportAckDto,
  type ReportCardCellDto,
  type ReportCardDataDto,
} from "@pvh/shared";
import { formatDate, formatDateTime } from "@/shared/lib/format";

const cells = (list: ReportCardCellDto[]) => (list.length ? list.map((c) => c.text).join("   ") : "");
const th = "border border-border-strong px-2 py-1.5 text-center font-semibold";
const td = "border border-border-strong px-2 py-1.5";

// Phiếu liên lạc một học sinh (bước 53), dùng chung cho màn hình và bản in. Không nền giấy ô li; số tabular-nums.
// `print`: bản in (chữ chìm tên trường, chỗ kí để trống, dòng "Bản in lúc …, phiên bản N").
export function ReportCardSheet({
  data,
  version,
  sentAt,
  ack,
  print = false,
  printedAt,
}: {
  data: ReportCardDataDto;
  version?: number;
  sentAt?: string | null;
  ack?: ReportAckDto | null;
  print?: boolean;
  printedAt?: string;
}) {
  const p = data.period;
  const mid = data.provisional;
  return (
    <article className={`report-card-page relative space-y-3 text-sm text-foreground ${print ? "" : "rounded-2xl border border-border bg-surface p-4 shadow-(--shadow-card)"}`}>
      {print && (
        <div aria-hidden className="report-watermark">
          {data.header.schoolName}
        </div>
      )}
      <header className="grid gap-2 sm:grid-cols-2 print:grid-cols-2">
        <div className="text-center">
          {data.header.authorityLine && <p className="uppercase">{data.header.authorityLine}</p>}
          <p className="font-bold uppercase">{data.header.schoolName}</p>
        </div>
        {data.header.showMotto && (
          <div className="text-center">
            <p className="font-bold">CỘNG HOÀ XÃ HỘI CHỦ NGHĨA VIỆT NAM</p>
            <p className="font-semibold underline underline-offset-4">Độc lập – Tự do – Hạnh phúc</p>
          </div>
        )}
      </header>
      <div className="text-center">
        <h2 className="text-lg font-bold uppercase">Phiếu liên lạc – {p.name}</h2>
        <p>
          Từ ngày {formatDate(p.fromDate)} đến ngày {formatDate(p.toDate)} · {data.semesterName} · Năm học {data.schoolYearName}
        </p>
      </div>
      <p>
        Học sinh: <strong>{data.student.fullName}</strong> · Mã học sinh: <span className="tabular-nums">{data.student.code}</span> · Lớp: <strong>{data.className}</strong>
      </p>

      <div className="overflow-x-auto print:overflow-visible">
        <table className="w-full min-w-[34rem] border-collapse tabular-nums print:min-w-0">
          <thead>
            <tr>
              <th className={`${th} sticky left-0 bg-surface-muted text-left print:static`}>Môn học</th>
              <th className={`${th} bg-surface-muted`}>ĐĐGtx</th>
              <th className={`${th} bg-surface-muted`}>ĐĐGgk</th>
              <th className={`${th} bg-surface-muted`}>ĐĐGck</th>
              <th className={`${th} bg-surface-muted`}>{mid ? "TB tạm" : "ĐTB môn"}</th>
            </tr>
          </thead>
          <tbody>
            {data.subjects.map((s) => (
              <tr key={s.subjectId}>
                <th scope="row" className={`${td} sticky left-0 bg-surface text-left font-medium print:static`}>
                  {s.name}
                </th>
                <td className={`${td} text-center`}>{s.exempt ? "Miễn" : cells(s.tx)}</td>
                <td className={`${td} text-center`}>{cells(s.gk)}</td>
                <td className={`${td} text-center`}>{cells(s.ck)}</td>
                <td className={`${td} text-center font-semibold`}>
                  {s.exempt ? "Miễn" : s.gradingType === "SCORE" ? (s.average === null ? "–" : formatScore(s.average)) : s.verdict ? SCORE_VERDICT_SHORT[s.verdict] : "–"}
                  {mid && (s.average !== null || s.verdict) && <span className="ml-1 text-xs font-normal text-muted">(tạm)</span>}
                </td>
              </tr>
            ))}
            {data.subjects.length === 0 && (
              <tr>
                <td colSpan={5} className={`${td} text-center text-muted`}>
                  Chưa có môn học nào.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <table className="w-full border-collapse tabular-nums">
        <thead>
          <tr>
            <th className={`${th} bg-surface-muted`}>Nghỉ có phép</th>
            <th className={`${th} bg-surface-muted`}>Nghỉ không phép</th>
            <th className={`${th} bg-surface-muted`}>KQRL{mid ? " (tạm)" : ""}</th>
            <th className={`${th} bg-surface-muted`}>KQHT{mid ? " (tạm)" : ""}</th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <td className={`${td} text-center`}>{data.absences?.excused ?? "–"}</td>
            <td className={`${td} text-center`}>{data.absences?.unexcused ?? "–"}</td>
            <td className={`${td} text-center font-semibold`}>{data.conduct ? RESULT_LEVEL_NAMES[data.conduct] : "–"}</td>
            <td className={`${td} text-center font-semibold`}>{data.learning ? RESULT_LEVEL_NAMES[data.learning] : "–"}</td>
          </tr>
        </tbody>
      </table>
      {!data.learning && data.learningReasons.length > 0 && (
        <p className="text-xs text-muted">KQHT chưa xếp được: {data.learningReasons.join("; ")}.</p>
      )}
      <p>
        <strong>Nề nếp:</strong> {data.comment ?? "…"}
      </p>

      <footer className="grid gap-4 pt-2 sm:grid-cols-2 print:grid-cols-2">
        <div className="space-y-1">
          <p className="font-semibold">Ý kiến của cha mẹ học sinh</p>
          {!print && ack ? (
            <>
              <p className="italic">{ack.sentence}</p>
              {ack.comment && <p>“{ack.comment}”</p>}
              <p className="text-xs text-muted">
                {REPORT_RELATION_NAMES[ack.relation]} · {REPORT_ACK_SOURCE}
              </p>
            </>
          ) : (
            <div className="h-20" aria-hidden />
          )}
          {print && <p className="text-xs">(Kí và ghi rõ họ tên)</p>}
        </div>
        <div className="space-y-1 text-center">
          <p>{sentAt ? `Ngày ${formatDate(sentAt)}` : "Ngày … tháng … năm …"}</p>
          <p className="font-semibold">Giáo viên chủ nhiệm</p>
          <div className="h-14" aria-hidden />
          <p className="font-semibold">{data.homeroomName ?? ""}</p>
        </div>
      </footer>

      <div className="space-y-1 text-xs text-muted">
        {mid && <p>{REPORT_PROVISIONAL_NOTE}</p>}
        <p>{RANKING_NOTE}</p>
        <p>
          {REPORT_PERIOD_KIND_NAMES[p.kind]}
          {version ? ` · phiên bản ${version}` : ""}
          {sentAt ? ` · gửi lúc ${formatDateTime(sentAt)}` : " · chưa gửi"}
        </p>
      </div>
      {print && (
        <p className="report-print-footer text-xs">
          Bản in lúc {formatDateTime(printedAt ?? new Date().toISOString())}
          {version ? ` – phiên bản ${version}` : ""}
        </p>
      )}
    </article>
  );
}
