"use client";

import { useState } from "react";
import { useData } from "@/shared/lib/use-data";
import { getMyScores } from "../api/scores-api";
import { StudentReportView } from "./score-views";
import { YearPicker } from "./year-picker";
import { Skeleton, ErrorState } from "@/shared/ui";

// Cổng học sinh: chỉ điểm của chính em, chỉ điểm giáo viên đã công bố; không có điểm bạn khác hay xếp hạng.
// Bước 35: chọn được năm học trước của chính em (em đã ra trường/chờ xếp lớp mặc định xem năm gần nhất).
// Truyền `yearId` + `onYearChange` để trang dùng chung một năm cho phần tổng kết.
export function StudentScores({ yearId, onYearChange }: { yearId?: string; onYearChange?: (schoolYearId: string) => void } = {}) {
  const [own, setOwn] = useState("");
  const year = yearId ?? own;
  const report = useData(getMyScores, year);
  if (report.error) return <ErrorState message={report.error} onRetry={report.reload} />;
  if (!report.data) return <Skeleton />;
  return (
    <div className="space-y-4">
      <YearPicker years={report.data.years} value={year || report.data.schoolYearId || ""} onChange={onYearChange ?? setOwn} />
      <StudentReportView report={report.data} />
    </div>
  );
}
