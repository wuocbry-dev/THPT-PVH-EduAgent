"use client";

import { PAST_YEAR_NOTE, type ViewableYearDto } from "@pvh/shared";
import { Alert, Select } from "@/shared/ui";

// Bộ chọn năm học ở các trang xem điểm, tổng kết, lớp chủ nhiệm (bước 35). Danh sách năm do API trả theo người xem
// (BGH: mọi năm; giáo viên: năm có phân công/chủ nhiệm; học sinh: năm của chính em). Chỉ hiện khi có từ hai năm.
export function YearPicker({
  years,
  value,
  onChange,
}: {
  years: ViewableYearDto[];
  value: string; // "" = năm mặc định (năm hiện hành)
  onChange: (schoolYearId: string) => void;
}) {
  if (years.length < 2) return null;
  const current = value || years.find((y) => y.isCurrent)?.id || "";
  return (
    <label className="space-y-1.5 text-sm font-medium">
      <span className="block">Năm học</span>
      <Select value={current} onChange={(e) => onChange(e.target.value)} className="w-auto">
        {years.map((y) => (
          <option key={y.id} value={y.id}>
            {y.name}
            {y.isCurrent ? " (hiện hành)" : y.closed ? " (đã kết thúc)" : ""}
          </option>
        ))}
      </Select>
    </label>
  );
}

// Lời nhắc khi đang xem năm học đã kết thúc: chỉ xem, không sửa.
export function PastYearNote({ closed, yearName }: { closed: boolean; yearName?: string | null }) {
  if (!closed) return null;
  return (
    <Alert tone="info" title={yearName ? `Năm học ${yearName}` : undefined}>
      {PAST_YEAR_NOTE}
    </Alert>
  );
}
