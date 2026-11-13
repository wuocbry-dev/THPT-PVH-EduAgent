"use client";

import type { ScoreContextDto } from "@pvh/shared";
import { useState, type ReactNode } from "react";
import { useData } from "@/shared/lib/use-data";
import { DataState, EmptyState, Select } from "@/shared/ui";
import { PastYearNote, YearPicker } from "@/features/scores";
import { getTermContext } from "../api/term-results-api";
import { ClassTermResults } from "./class-term-results";
import { ConductSheet } from "./conduct-sheet";

// Bộ chọn lớp chủ nhiệm (khi chủ nhiệm nhiều lớp) và kỳ, dùng chung cho thẻ Rèn luyện và thẻ Tổng kết lớp.
function HomeroomPicker({
  withYear,
  children,
}: {
  withYear: boolean;
  children: (ctx: { classId: string; semesterId: string }) => ReactNode;
}) {
  const [yearId, setYearId] = useState("");
  const ctx = useData(getTermContext, yearId);
  const [classId, setClassId] = useState<string | null>(null);
  const [period, setPeriod] = useState<string | null>(null);
  const data: ScoreContextDto | null = ctx.data;
  const cls = classId ?? data?.homeroomClasses[0]?.id ?? "";
  const semesterId = period ?? data?.currentSemesterId ?? "";
  return (
    <DataState loading={!data} error={ctx.error} onRetry={ctx.reload} hasData={!!data}>
      {data && (
        <div className="mb-4 space-y-3">
          <YearPicker years={data.years} value={yearId} onChange={(y) => (setYearId(y), setClassId(null), setPeriod(null))} />
          <PastYearNote closed={data.yearClosed} yearName={data.schoolYearName} />
        </div>
      )}
      {data && data.homeroomClasses.length === 0 ? (
        <EmptyState title="Bạn không chủ nhiệm lớp nào trong năm học này">Mục này chỉ dành cho giáo viên chủ nhiệm.</EmptyState>
      ) : (
        data && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              {data.homeroomClasses.length > 1 && (
                <label className="space-y-1.5 text-sm font-medium">
                  <span className="block">Lớp</span>
                  <Select value={cls} onChange={(e) => setClassId(e.target.value)} className="w-auto">
                    {data.homeroomClasses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
              <label className="space-y-1.5 text-sm font-medium">
                <span className="block">Kỳ</span>
                <Select value={semesterId} onChange={(e) => setPeriod(e.target.value)} className="w-auto">
                  {data.semesters.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name}
                    </option>
                  ))}
                  {withYear && <option value="">Cả năm</option>}
                </Select>
              </label>
            </div>
            {children({ classId: cls, semesterId })}
          </div>
        )
      )}
    </DataState>
  );
}

// Thẻ "Rèn luyện" của trang Lớp chủ nhiệm: đánh giá rèn luyện và số buổi nghỉ theo học kỳ.
export function HomeroomConduct() {
  return (
    <HomeroomPicker withYear={false}>
      {({ classId, semesterId }) => <ConductSheet key={`${classId}:${semesterId}`} classId={classId} semesterId={semesterId} />}
    </HomeroomPicker>
  );
}

// Thẻ "Tổng kết lớp": xếp loại học tập, rèn luyện, kết quả cuối năm, danh hiệu của cả lớp.
export function HomeroomTermResults() {
  return (
    <HomeroomPicker withYear>
      {({ classId, semesterId }) => <ClassTermResults key={`${classId}:${semesterId}`} classId={classId} semesterId={semesterId} />}
    </HomeroomPicker>
  );
}
