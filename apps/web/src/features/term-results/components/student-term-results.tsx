"use client";

import { RANKING_NOTE } from "@pvh/shared";
import { useData } from "@/shared/lib/use-data";
import { DataState, Section, Table } from "@/shared/ui";
import { getMyTerm } from "../api/term-results-api";
import { LevelBadge, OutcomeBadge, RankingNote, SubjectResult, TitleBadge } from "./term-parts";

// Trang Điểm của em: kết quả tổng kết học kỳ / cả năm, chỉ khi nhà trường đã chốt và công bố. Không so sánh với bạn khác.
// `schoolYearId` rỗng = năm mặc định của em (năm hiện hành, hoặc năm gần nhất nếu em đã ra trường).
export function StudentTermResults({ schoolYearId = "" }: { schoolYearId?: string } = {}) {
  const mine = useData(getMyTerm, schoolYearId);
  const periods = mine.data?.periods ?? [];
  return (
    <Section
      title="Kết quả học kỳ / cả năm"
      description="Xếp loại học tập, rèn luyện và kết quả cuối năm hiện ở đây sau khi nhà trường tổng kết và công bố."
    >
      <DataState
        loading={!mine.data && !mine.error}
        error={mine.error}
        onRetry={mine.reload}
        hasData={!!mine.data}
        empty={periods.length === 0}
        emptyTitle="Chưa có kết quả tổng kết"
        emptyText="Khi nhà trường công bố tổng kết học kỳ hoặc cả năm, kết quả của em sẽ hiện ở đây và em sẽ nhận được thông báo."
      >
        <div className="space-y-5">
          {periods.map((p) => {
            const r = p.result;
            const year = p.semesterId === null;
            return (
              <article key={p.semesterId ?? "year"} className="space-y-3 rounded-2xl border border-border bg-surface p-4 shadow-sm">
                <h3 className="text-lg font-semibold">{p.periodName}</h3>
                <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
                  <div>
                    <dt className="text-muted">Học tập</dt>
                    <dd className="mt-1">
                      <LevelBadge level={r.learning} />
                      {r.relearning && <span className="ml-2 text-xs text-muted">Sau kiểm tra lại: <LevelBadge level={r.relearning} /></span>}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Rèn luyện</dt>
                    <dd className="mt-1">
                      <LevelBadge level={r.conduct} empty="Chưa đánh giá" />
                    </dd>
                  </div>
                  <div>
                    <dt className="text-muted">Số buổi nghỉ (có phép / không phép)</dt>
                    <dd className="mt-1 tabular-nums">{r.absences ? `${r.absences.excused} / ${r.absences.unexcused}` : "–"}</dd>
                  </div>
                  {year && (
                    <div>
                      <dt className="text-muted">Kết quả cuối năm</dt>
                      <dd className="mt-1 flex flex-wrap gap-2">
                        <OutcomeBadge outcome={r.outcome} />
                        <TitleBadge title={r.title} />
                      </dd>
                    </div>
                  )}
                </dl>
                {r.conductComment && <p className="text-sm">Nhận xét của giáo viên chủ nhiệm: {r.conductComment}</p>}
                {[...r.learningReasons, ...r.outcomeReasons].length > 0 && (
                  <ul className="list-disc pl-5 text-sm text-muted">
                    {[...r.learningReasons, ...r.outcomeReasons].map((x) => (
                      <li key={x}>{x}</li>
                    ))}
                  </ul>
                )}
                <Table dense label={`Kết quả từng môn – ${p.periodName}`}>
                  <thead className="border-b border-border">
                    <tr>
                      <th className="px-2 py-2">Môn</th>
                      <th className="px-2 py-2 text-center">{year ? "Cả năm" : "Học kỳ"}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {p.subjects.map((s, i) => (
                      <tr key={s.id}>
                        <td className="px-2 py-1.5">{s.name}</td>
                        <td className="px-2 py-1.5 text-center">
                          <SubjectResult s={r.subjects[i] ?? null} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </Table>
              </article>
            );
          })}
        </div>
      </DataState>
      <RankingNote note={mine.data?.note ?? RANKING_NOTE} />
    </Section>
  );
}
