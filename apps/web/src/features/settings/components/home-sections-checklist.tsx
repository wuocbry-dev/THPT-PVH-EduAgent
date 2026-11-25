"use client";

import { formatHomeSections, HOME_SECTION_INFO, HOME_SECTIONS, parseHomeSections, type HomeSection } from "@pvh/shared";
import { useState } from "react";
import { Checkbox } from "@/shared/ui";

// Các khối trang chủ (site.home_sections, bước 49): một ô đánh dấu mỗi khối kèm mô tả, thứ tự cố định. Giá trị:
// '' = tất cả (mặc định), 'none' = tắt hết, còn lại là danh sách phân cách dấu phẩy.
export function HomeSectionsChecklist({
  value,
  disabled,
  onChange,
}: {
  value: string;
  disabled: boolean;
  onChange?: (value: string) => void;
}) {
  const [chosen, setChosen] = useState<HomeSection[]>(parseHomeSections(value));

  function toggle(section: HomeSection) {
    const next = chosen.includes(section) ? chosen.filter((s) => s !== section) : [...chosen, section];
    setChosen(next);
    onChange?.(formatHomeSections(next));
  }

  return (
    <fieldset className="grid gap-x-4 sm:grid-cols-2">
      <legend className="sr-only">Các khối trên trang chủ</legend>
      {HOME_SECTIONS.map((s) => (
        <Checkbox
          key={s}
          checked={chosen.includes(s)}
          onChange={() => toggle(s)}
          disabled={disabled}
          label={HOME_SECTION_INFO[s].label}
          description={HOME_SECTION_INFO[s].description}
        />
      ))}
      {chosen.length === 0 && <p className="text-sm text-warning sm:col-span-2">Đã tắt mọi khối: trang chủ chỉ còn banner.</p>}
    </fieldset>
  );
}
