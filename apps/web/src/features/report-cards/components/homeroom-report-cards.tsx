"use client";

import { REPORT_PERIOD_KIND_NAMES } from "@pvh/shared";
import { useState } from "react";
import { formatDate } from "@/shared/lib/format";
import { useData } from "@/shared/lib/use-data";
import { DataState, EmptyState, Select } from "@/shared/ui";
import { listReportPeriods } from "../api/report-cards-api";
import { ReportClassPanel } from "./report-class-panel";

// Trang "Phiếu liên lạc" của giáo viên chủ nhiệm (bước 53): chọn đợt (mặc định đợt mới nhất) và lớp chủ nhiệm.
export function HomeroomReportCards() {
  const list = useData(listReportPeriods, "");
  const [periodPick, setPeriodPick] = useState<string | null>(null);
  const [classPick, setClassPick] = useState<string | null>(null);
  const data = list.data;
  const periodId = periodPick ?? data?.periods[0]?.id ?? "";
  const classId = classPick ?? data?.homeroomClasses[0]?.id ?? "";

  return (
    <DataState loading={!data && !list.error} error={list.error} onRetry={list.reload} hasData={!!data}>
      {data &&
        (data.periods.length === 0 ? (
          <EmptyState>Ban giám hiệu chưa tạo đợt báo điểm nào cho năm học này. Khi có đợt, phiếu liên lạc của lớp hiện ở đây.</EmptyState>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-sm">
                <span className="block">Đợt báo điểm</span>
                <Select value={periodId} onChange={(e) => setPeriodPick(e.target.value)} className="w-auto">
                  {data.periods.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name} ({REPORT_PERIOD_KIND_NAMES[p.kind]}, {formatDate(p.fromDate)} – {formatDate(p.toDate)})
                    </option>
                  ))}
                </Select>
              </label>
              {data.homeroomClasses.length > 1 && (
                <label className="space-y-1 text-sm">
                  <span className="block">Lớp</span>
                  <Select value={classId} onChange={(e) => setClassPick(e.target.value)} className="w-auto">
                    {data.homeroomClasses.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </Select>
                </label>
              )}
            </div>
            {classId ? <ReportClassPanel key={`${periodId}:${classId}`} periodId={periodId} classId={classId} /> : <EmptyState>Bạn không chủ nhiệm lớp nào năm học này.</EmptyState>}
          </div>
        ))}
    </DataState>
  );
}
