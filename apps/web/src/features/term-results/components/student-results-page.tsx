"use client";

import { useState } from "react";
import { StudentScores } from "@/features/scores";
import { StudentTermResults } from "./student-term-results";

// Trang "Điểm của em": điểm từng môn và kết quả tổng kết dùng chung một bộ chọn năm học (bước 35).
export function StudentResultsPage() {
  const [yearId, setYearId] = useState("");
  return (
    <>
      <StudentScores yearId={yearId} onYearChange={setYearId} />
      <StudentTermResults schoolYearId={yearId} />
    </>
  );
}
