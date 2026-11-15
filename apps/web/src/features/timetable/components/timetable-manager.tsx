"use client";

import { AssistantPageMark } from "@/shared/lib/assistant-page";
import { useState } from "react";
import { useData } from "@/shared/lib/use-data";
import { getFrame, listClasses, listRooms, listSemesters, listTeachers, listVersions } from "../api/timetable-api";
import type { EditorContext } from "./context";
import { FrameTab } from "./frame-tab";
import { GridTab } from "./grid-tab";
import { SuggestTab } from "./suggest-tab";
import { VersionsTab } from "./versions-tab";
import { ViewsTab } from "./views-tab";
import { Select, Skeleton, Tabs, ErrorState } from "@/shared/ui";

const TABS = [
  { id: "grid", label: "Xếp lịch theo lớp" },
  { id: "suggest", label: "Gợi ý xếp lịch" },
  { id: "views", label: "Xem theo giáo viên / phòng" },
  { id: "versions", label: "Phiên bản và công bố" },
  { id: "frame", label: "Khung tiết và tiết cố định" },
] as const;

const loadAll = async () => {
  const [frame, versions, semesters, classes, rooms, teachers] = await Promise.all([
    getFrame(),
    listVersions(),
    listSemesters(),
    listClasses(),
    listRooms(),
    listTeachers(),
  ]);
  return { frame, versions, semesters, classes, rooms, teachers };
};

// Trang thời khoá biểu của Ban giám hiệu (xếp, công bố) và ADMIN (chỉ xem).
export function TimetableManager({ readOnly = false }: { readOnly?: boolean }) {
  const data = useData(loadAll, undefined);
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("grid");
  const [versionId, setVersionId] = useState("");

  if (data.error) return <ErrorState message={data.error} onRetry={data.reload} />;
  if (!data.data) return <Skeleton />;
  const d = data.data;
  // Mặc định: bản nháp mới nhất, không có thì bản công bố mới nhất.
  const version = d.versions.find((v) => v.id === versionId) ?? d.versions.find((v) => v.status === "DRAFT") ?? d.versions[0] ?? null;
  const ctx: EditorContext = { ...d, version, selectVersion: setVersionId, readOnly, reload: data.reload };

  return (
    <div className="space-y-4">
      <AssistantPageMark page={{ kind: "timetable" }} />
      <div className="flex flex-wrap items-center gap-3 print:hidden">
        <label className="flex w-full min-w-0 flex-wrap items-center gap-2 text-sm font-medium sm:w-auto">
          <span className="shrink-0">Phiên bản đang xem</span>
          <Select value={version?.id ?? ""} onChange={(e) => setVersionId(e.target.value)} className="w-full min-w-0 sm:w-auto sm:max-w-md">
            {d.versions.map((v) => (
              <option key={v.id} value={v.id}>
                {v.name} · {v.semesterName} · {v.status === "DRAFT" ? "nháp" : v.status === "PUBLISHED" ? "đã công bố" : "lưu trữ"}
              </option>
            ))}
            {d.versions.length === 0 && <option value="">Chưa có</option>}
          </Select>
        </label>
      </div>
      <Tabs
        label="Thời khoá biểu"
        items={TABS.filter((t) => !readOnly || t.id !== "suggest").map(({ id, label }) => ({ id, label }))}
        value={tab}
        onChange={setTab}
        className="print:hidden"
      />
      {tab === "grid" && <GridTab key={version?.id} ctx={ctx} />}
      {tab === "suggest" && (
        <SuggestTab
          ctx={ctx}
          onOpenVersion={(id) => {
            setVersionId(id);
            setTab("grid");
          }}
        />
      )}
      {tab === "views" && <ViewsTab ctx={ctx} />}
      {tab === "versions" && <VersionsTab ctx={ctx} />}
      {tab === "frame" && <FrameTab ctx={ctx} />}
    </div>
  );
}
