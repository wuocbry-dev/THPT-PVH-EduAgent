"use client";

import { formatHomeSections, HOME_SECTION_INFO, HOME_SECTIONS, parseHomeSections, type HomeSection } from "@pvh/shared";
import { useState } from "react";
import { Checkbox } from "@/shared/ui";

// Các khối trang chủ (site.home_sections, bước 49): một ô đánh dấu mỗi khối kèm mô tả, thứ tự cố định. Giá trị gửi qua ô ẩn:
// '' = tất cả (mặc định), 'none' = tắt hết, còn lại là danh sách phân cách dấu phẩy.
export function HomeSectionsChecklist({
  name,
  value,
  disabled,
  describedBy,
  onChange,
}: {
  name: string;
  value: string;
  disabled: boolean;
  describedBy?: string;
  onChange?: (value: string) => void;
}) {
  const [chosen, setChosen] = useState<HomeSection[]>(parseHomeSections(value));

  function toggle(section: HomeSection) {
    const next = chosen.includes(section) ? chosen.filter((s) => s !== section) : [...chosen, section];
    setChosen(next);
    onChange?.(formatHomeSections(next));
  }

  return (
    <fieldset className="space-y-1" aria-describedby={describedBy}>
      <legend className="sr-only">Các khối trên trang chủ</legend>
      <input type="hidden" name={name} value={formatHomeSections(chosen)} />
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
      {chosen.length === 0 && <p className="text-sm text-warning">Đã tắt mọi khối: trang chủ chỉ còn banner.</p>}
    </fieldset>
  );
}
