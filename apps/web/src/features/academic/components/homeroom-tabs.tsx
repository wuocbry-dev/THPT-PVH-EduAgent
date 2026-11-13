"use client";

import { useState, type ReactNode } from "react";
import { Tabs } from "@/shared/ui";

type Tab = "lop" | "diem" | "ren-luyen" | "tong-ket";

// Trang Lớp chủ nhiệm (cổng giáo viên): các thẻ Danh sách lớp / Bảng điểm / Rèn luyện / Tổng kết lớp. Nội dung do trang ghép
// từ các feature (academic: danh sách, mã kích hoạt; scores: bảng điểm đã công bố; term-results: rèn luyện, tổng kết) nên nhận
// sẵn dưới dạng ReactNode.
export function HomeroomTabs({
  roster,
  scores,
  conduct,
  results,
}: {
  roster: ReactNode;
  scores: ReactNode;
  conduct: ReactNode;
  results: ReactNode;
}) {
  const [tab, setTab] = useState<Tab>("lop");
  return (
    <Tabs
      label="Lớp chủ nhiệm"
      items={[
        { id: "lop", label: "Danh sách lớp" },
        { id: "diem", label: "Bảng điểm" },
        { id: "ren-luyen", label: "Rèn luyện" },
        { id: "tong-ket", label: "Tổng kết lớp" },
      ]}
      value={tab}
      onChange={setTab}
      className="[&>[role=tablist]]:print:hidden"
    >
      {{ lop: roster, diem: scores, "ren-luyen": conduct, "tong-ket": results }[tab]}
    </Tabs>
  );
}
