"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "@/shared/ui";

type Tab = "lop" | "diem";

// Trang Lớp chủ nhiệm (cổng giáo viên): hai thẻ Danh sách lớp / Bảng điểm. Nội dung do trang ghép từ hai feature
// (academic: danh sách, mã kích hoạt; scores: bảng điểm đã công bố) nên nhận sẵn dưới dạng ReactNode.
export function HomeroomTabs({ roster, scores }: { roster: ReactNode; scores: ReactNode }) {
  const [tab, setTab] = useState<Tab>("lop");
  return (
    <Tabs
      label="Lớp chủ nhiệm"
      items={[
        { id: "lop", label: "Danh sách lớp" },
        { id: "diem", label: "Bảng điểm" },
      ]}
      value={tab}
      onChange={setTab}
      className="[&>[role=tablist]]:print:hidden"
    >
      {tab === "lop" ? roster : scores}
    </Tabs>
  );
}
