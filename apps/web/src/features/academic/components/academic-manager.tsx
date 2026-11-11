"use client";

import { useState } from "react";
import { Tabs } from "@/shared/ui";
import { DepartmentSection, RoomSection, SubjectSection } from "./catalog-sections";
import { ClassSection } from "./class-section";
import { SchoolYearSection } from "./school-year-section";

const TABS = [
  { id: "year", label: "Năm học và học kỳ", Section: SchoolYearSection },
  { id: "class", label: "Lớp học", Section: ClassSection },
  { id: "subject", label: "Môn học", Section: SubjectSection },
  { id: "department", label: "Tổ chuyên môn", Section: DepartmentSection },
  { id: "room", label: "Phòng bộ môn", Section: RoomSection },
] as const;

export function AcademicManager() {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("class");
  const active = TABS.find((t) => t.id === tab) ?? TABS[0];

  return (
    <Tabs label="Dữ liệu học vụ" items={TABS.map(({ id, label }) => ({ id, label }))} value={tab} onChange={setTab}>
      <active.Section />
    </Tabs>
  );
}
