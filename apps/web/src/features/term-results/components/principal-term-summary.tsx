"use client";

import {
  HOMEROOM_MISSING_FILTER,
  HOMEROOM_PROBLEM_CONSEQUENCE,
  RESULT_LEVEL_NAMES,
  RESULT_LEVELS,
  STUDENT_TITLE_NAMES,
  STUDENT_TITLES,
  YEAR_OUTCOME_NAMES,
  YEAR_OUTCOMES,
  type TermSummaryDto,
  type TermSummaryGroupDto,
} from "@pvh/shared";
import Link from "next/link";
import { useState } from "react";
import { PastYearNote, YearPicker } from "@/features/scores";
import { errorText, useData } from "@/shared/lib/use-data";
import { usePortalBase } from "@/shared/lib/use-portal-base";
import { Alert, Badge, Button, DataState, EmptyState, errorClass, Section, Select, Table, useConfirm, useToast } from "@/shared/ui";
import { downloadTermSummary, finalizeTerm, getTermContext, getTermSummary, publishTerm } from "../api/term-results-api";
import { ClassTermResults } from "./class-term-results";
import { ConductSheet } from "./conduct-sheet";
import { LevelBadge, LevelShareChart, OutcomeBadge, pctText, RankingNote, TitleBadge } from "./term-parts";

// Khoá rỗng = chưa có ngữ cảnh; "năm::" = cả năm toàn trường của năm đang xem.
const loadSummary = (key: string) => {
  if (!key) return Promise.resolve(null);
  const [schoolYearId = "", semesterId = "", grade = ""] = key.split(":");
  return getTermSummary({ schoolYearId, semesterId, gradeLevel: grade ? Number(grade) : "" });
};

const cell = (n: number, total: number) => (
  <>
    {n} <span className="text-xs text-muted">({pctText(n, total)})</span>
  </>
);

// Bảng thay thế cho biểu đồ: số lượng và tỉ lệ từng mức theo nhóm (toàn trường, khối, lớp). Bấm lớp để xem chi tiết.
function GroupTable({ id, rows, year, onClass }: { id?: string; rows: TermSummaryGroupDto[]; year: boolean; onClass?: (classId: string) => void }) {
  return (
    <Table stickyFirstColumn dense label="Tổng kết theo nhóm" wrapperClassName="scroll-mt-24">
      <thead id={id} className="border-b border-border">
        <tr>
          <th className="px-2 py-2">Nhóm</th>
          <th className="px-2 py-2 text-right">Sĩ số</th>
          <th className="px-2 py-2 text-right">Đã chốt</th>
          {RESULT_LEVELS.map((l) => (
            <th key={l} className="px-2 py-2 text-right whitespace-nowrap">
              Học tập {RESULT_LEVEL_NAMES[l]}
            </th>
          ))}
          <th className="px-2 py-2 text-right whitespace-nowrap">Chưa đủ dữ liệu</th>
          {RESULT_LEVELS.map((l) => (
            <th key={`c${l}`} className="px-2 py-2 text-right whitespace-nowrap">
              Rèn luyện {RESULT_LEVEL_NAMES[l]}
            </th>
          ))}
          {year && YEAR_OUTCOMES.map((o) => <th key={o} className="px-2 py-2 text-right whitespace-nowrap">{YEAR_OUTCOME_NAMES[o]}</th>)}
          {year && STUDENT_TITLES.map((t) => <th key={t} className="px-2 py-2 text-right whitespace-nowrap">{STUDENT_TITLE_NAMES[t]}</th>)}
        </tr>
      </thead>
      <tbody className="divide-y divide-border">
        {rows.map((g) => (
          <tr key={g.key}>
            <td className="px-2 py-1.5 whitespace-nowrap">
              {onClass && g.classId ? (
                <Button size="sm" variant="ghost" onClick={() => onClass(g.classId!)}>
                  {g.label}
                </Button>
              ) : (
                g.label
              )}
            </td>
            <td className="px-2 py-1.5 text-right tabular-nums">{g.students}</td>
            <td className="px-2 py-1.5 text-right tabular-nums">{g.finalized}</td>
            {RESULT_LEVELS.map((l) => (
              <td key={l} className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                {cell(g.learning[l], g.students)}
              </td>
            ))}
            <td className="px-2 py-1.5 text-right tabular-nums">{g.learning.NONE}</td>
            {RESULT_LEVELS.map((l) => (
              <td key={`c${l}`} className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
                {cell(g.conduct[l], g.students)}
              </td>
            ))}
            {year && YEAR_OUTCOMES.map((o) => <td key={o} className="px-2 py-1.5 text-right tabular-nums">{g.outcomes[o]}</td>)}
            {year && STUDENT_TITLES.map((t) => <td key={t} className="px-2 py-1.5 text-right tabular-nums">{g.titles[t]}</td>)}
          </tr>
        ))}
      </tbody>
    </Table>
  );
}

// Cổng BGH: tổng kết học kỳ / cả năm theo khối và toàn trường (tỉ lệ từng mức học tập, rèn luyện; kết quả cuối năm, danh hiệu),
// chốt (học kỳ đã khoá sổ) và công bố cho học sinh, xem chi tiết từng lớp (tổng kết, rèn luyện, nhập kết quả sau hè).
export function PrincipalTermSummary() {
  const [yearId, setYearId] = useState("");
  const ctx = useData(getTermContext, yearId);
  const [period, setPeriod] = useState<string | null>(null);
  const [grade, setGrade] = useState<number | "">("");
  const [classId, setClassId] = useState("");
  const [error, setError] = useState<string | null>(null);
  const ask = useConfirm();
  const toast = useToast();
  const base = usePortalBase();

  const semesterId = period ?? ctx.data?.currentSemesterId ?? "";
  const summary = useData(loadSummary, ctx.data ? `${ctx.data.schoolYearId ?? ""}:${semesterId}:${grade}` : "");
  const s: TermSummaryDto | null = ctx.data ? summary.data : null;
  const year = s?.semesterId === null;
  const scope = grade ? `khối ${grade}` : "toàn trường";

  async function run(action: () => Promise<unknown>) {
    setError(null);
    try {
      await action();
    } catch (err) {
      setError(errorText(err));
    }
  }

  async function onFinalize() {
    if (!s) return;
    const missing = s.school.learning.NONE;
    const ok = await ask({
      title: `Chốt tổng kết ${year ? "cả năm" : s.periodName} ${scope}?`,
      message: `Lưu cố định kết quả của ${s.school.students - s.school.finalized} học sinh chưa chốt. Sau khi chốt, đổi công thức không làm đổi kết quả; sửa chỉ qua đề nghị điều chỉnh điểm hoặc khi mở lại rèn luyện.${
        missing ? ` Có ${missing} em chưa đủ dữ liệu xếp loại học tập.` : ""
      }${
        s.blockedClasses.length
          ? ` Lớp ${s.blockedClasses.map((c) => c.className).join(", ")} chưa có chủ nhiệm hoạt động nên ${s.blockedClasses.reduce((n, c) => n + c.missingConduct, 0)} em sẽ được chốt khi chưa có rèn luyện (nên gán chủ nhiệm và chờ nhập rèn luyện trước).`
          : ""
      }`,
      confirmLabel: "Chốt tổng kết",
    });
    if (!ok) return;
    await run(async () => {
      const res = await finalizeTerm({ semesterId: s.semesterId, gradeLevel: grade || undefined });
      summary.reload();
      toast.success(`Đã chốt ${res.students} học sinh của ${res.classes} lớp.`);
      // Bước 52: nói rõ nguyên nhân thiếu rèn luyện thay vì chỉ "thiếu dữ liệu".
      for (const c of res.noHomeroom) {
        toast.info(`Lớp ${c.className}: ${c.missingConduct} em chưa có rèn luyện vì ${c.problemText.toLowerCase()} (${HOMEROOM_PROBLEM_CONSEQUENCE}).`);
      }
    });
  }

  async function onPublish() {
    if (!s) return;
    const ok = await ask({
      title: `Công bố tổng kết ${year ? "cả năm" : s.periodName} ${scope}?`,
      message: "Học sinh của các lớp đã chốt sẽ xem được kết quả của mình và nhận thông báo (không kèm kết quả trong thông báo).",
      confirmLabel: "Công bố",
    });
    if (!ok) return;
    await run(async () => {
      const res = await publishTerm({ semesterId: s.semesterId, gradeLevel: grade || undefined });
      summary.reload();
      toast.success(`Đã công bố cho ${res.students} học sinh.`);
    });
  }

  return (
    <DataState loading={!ctx.data} error={ctx.error} onRetry={ctx.reload} hasData={!!ctx.data}>
      {ctx.data && !ctx.data.schoolYearId ? (
        <EmptyState>Chưa có năm học hiện hành.</EmptyState>
      ) : (
        ctx.data && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-end gap-3">
              <YearPicker years={ctx.data.years} value={yearId} onChange={(y) => (setYearId(y), setPeriod(null), setClassId(""))} />
              <label className="space-y-1 text-sm">
                <span className="block">Kỳ</span>
                <Select value={semesterId} onChange={(e) => (setPeriod(e.target.value), setClassId(""))} className="w-auto">
                  {ctx.data.semesters.map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.name} – {ctx.data!.schoolYearName}
                    </option>
                  ))}
                  <option value="">Cả năm – {ctx.data.schoolYearName}</option>
                </Select>
              </label>
              <label className="space-y-1 text-sm">
                <span className="block">Khối</span>
                <Select value={grade} onChange={(e) => (setGrade(e.target.value ? Number(e.target.value) : ""), setClassId(""))} className="w-auto">
                  <option value="">Toàn trường</option>
                  {[10, 11, 12].map((g) => (
                    <option key={g} value={g}>
                      Khối {g}
                    </option>
                  ))}
                </Select>
              </label>
              {s && (
                <>
                  <Button variant="secondary" onClick={() => void run(() => downloadTermSummary(s.schoolYearId, s.semesterId ?? "", grade))}>
                    Xuất Excel
                  </Button>
                  {s.canFinalize && <Button onClick={() => void onFinalize()}>Chốt tổng kết {scope}</Button>}
                  {s.canPublish && (
                    <Button variant="secondary" onClick={() => void onPublish()}>
                      Công bố {scope}
                    </Button>
                  )}
                </>
              )}
            </div>
            <PastYearNote closed={ctx.data.yearClosed} yearName={ctx.data.schoolYearName} />
            <RankingNote note={s?.note} />
            {error && <p className={errorClass}>{error}</p>}

            <DataState loading={!s && !summary.error} error={summary.error} onRetry={summary.reload} skeleton="tiles" hasData={!!s}>
              {s && (
                <div className="space-y-6">
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <span>
                      {s.periodName} – {s.schoolYearName}: {s.school.students} học sinh · đã chốt {s.school.finalized} · đã công bố {s.school.published}
                    </span>
                    {s.semesters.map((x) => (
                      <Badge key={x.id} tone={x.locked ? "primary" : "neutral"}>
                        {x.name}: {x.locked ? "đã khoá sổ" : "chưa khoá sổ"}
                      </Badge>
                    ))}
                  </div>
                  {!s.locked && (
                    <Alert tone="info">
                      {year ? "Cần khoá sổ cả hai học kỳ" : `Cần khoá sổ ${s.periodName}`} (mục Hạn nhập và khoá sổ) rồi mới chốt được tổng kết. Số liệu dưới đây
                      đang tính lại theo điểm đã công bố và có thể thay đổi.
                    </Alert>
                  )}
                  {s.blockedClasses.length > 0 && (
                    <Alert tone="warning" title="Lớp không chốt đủ được vì thiếu chủ nhiệm hoạt động">
                      <p>Chỉ giáo viên chủ nhiệm nhập được rèn luyện; các lớp dưới đây {HOMEROOM_PROBLEM_CONSEQUENCE}.</p>
                      <ul className="mt-1 list-disc pl-5">
                        {s.blockedClasses.map((c) => (
                          <li key={c.classId}>
                            Lớp {c.className}: {c.problemText} · {c.missingConduct} em chưa có rèn luyện
                          </li>
                        ))}
                      </ul>
                      <Link href={`${base}/hoc-vu?chu-nhiem=${HOMEROOM_MISSING_FILTER}`} className="mt-1 inline-block font-medium underline">
                        Gán chủ nhiệm ở Học vụ
                      </Link>
                    </Alert>
                  )}
                  {s.school.students === 0 ? (
                    <EmptyState>Chưa có học sinh nào trong {scope}.</EmptyState>
                  ) : (
                    <>
                      <div className="grid gap-4 xl:grid-cols-2">
                        <LevelShareChart
                          title="Tỉ lệ xếp loại học tập"
                          tableId="tong-ket-theo-nhom"
                          groups={[s.school, ...s.byGrade].map((g) => ({ key: g.key, label: g.label, total: g.students, counts: g.learning }))}
                        />
                        <LevelShareChart
                          title="Tỉ lệ xếp loại rèn luyện"
                          tableId="tong-ket-theo-nhom"
                          groups={[s.school, ...s.byGrade].map((g) => ({ key: `r${g.key}`, label: g.label, total: g.students, counts: g.conduct }))}
                        />
                      </div>
                      <Section title="Theo khối" headingLevel={3}>
                        <GroupTable id="tong-ket-theo-nhom" rows={[s.school, ...s.byGrade]} year={year} />
                      </Section>
                      <Section title="Theo lớp" description="Bấm tên lớp để xem bảng tổng kết của lớp." headingLevel={3}>
                        <GroupTable rows={s.byClass} year={year} onClass={setClassId} />
                      </Section>
                      {year && (
                        <Section title="Học sinh cần chú ý và danh hiệu" description="Kiểm tra lại, rèn luyện hè, ở lại lớp, chưa có kết quả, và học sinh có danh hiệu." headingLevel={3}>
                          {s.students.length === 0 ? (
                            <EmptyState>Không có học sinh nào trong danh sách.</EmptyState>
                          ) : (
                            <Table dense stickyFirstColumn label="Danh sách học sinh">
                              <thead className="border-b border-border">
                                <tr>
                                  <th className="px-2 py-2">Họ và tên</th>
                                  <th className="px-2 py-2">Lớp</th>
                                  <th className="px-2 py-2">Học tập</th>
                                  <th className="px-2 py-2">Rèn luyện</th>
                                  <th className="px-2 py-2">Kết quả</th>
                                  <th className="px-2 py-2">Danh hiệu</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-border">
                                {s.students.map((st) => (
                                  <tr key={st.studentId}>
                                    <td className="px-2 py-1.5 whitespace-nowrap">
                                      {st.fullName} <span className="font-mono text-xs text-muted">{st.studentCode}</span>
                                    </td>
                                    <td className="px-2 py-1.5">
                                      <Button size="sm" variant="ghost" onClick={() => setClassId(st.classId)}>
                                        {st.className}
                                      </Button>
                                    </td>
                                    <td className="px-2 py-1.5">
                                      <LevelBadge level={st.learning} />
                                    </td>
                                    <td className="px-2 py-1.5">
                                      <LevelBadge level={st.conduct} empty="Chưa đánh giá" />
                                    </td>
                                    <td className="px-2 py-1.5">
                                      <OutcomeBadge outcome={st.outcome} />
                                    </td>
                                    <td className="px-2 py-1.5">
                                      <TitleBadge title={st.title} />
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </Table>
                          )}
                        </Section>
                      )}
                    </>
                  )}
                </div>
              )}
            </DataState>

            {classId && (
              <section className="space-y-4 rounded-2xl border border-border bg-surface p-4 shadow-sm" aria-label="Chi tiết lớp">
                <Button variant="secondary" size="sm" onClick={() => setClassId("")}>
                  Đóng chi tiết lớp
                </Button>
                <ClassTermResults key={`${classId}:${semesterId}`} classId={classId} semesterId={semesterId} />
                {semesterId && (
                  <Section title="Rèn luyện của lớp" headingLevel={3}>
                    <ConductSheet key={`c${classId}:${semesterId}`} classId={classId} semesterId={semesterId} />
                  </Section>
                )}
              </section>
            )}
          </div>
        )
      )}
    </DataState>
  );
}
