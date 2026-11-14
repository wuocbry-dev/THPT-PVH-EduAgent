"use client";

import type { TaskAssigneeDto, TaskAssigneeGroupsDto, TaskAssigneeSelection, TaskGroup } from "@pvh/shared";
import { useMemo, useState } from "react";
import { Checkbox, Input } from "@/shared/ui";

interface Props {
  people: TaskAssigneeDto[];
  groups: TaskAssigneeGroupsDto | null;
  value: TaskAssigneeSelection;
  onChange: (value: TaskAssigneeSelection) => void;
  // Người đã nhận việc (khi thêm người): không hiện lại.
  exclude?: Set<string>;
}

const toggle = <T,>(list: T[] | undefined, item: T, on: boolean): T[] => {
  const rest = (list ?? []).filter((x) => x !== item);
  return on ? [...rest, item] : rest;
};

// Chọn người nhận: nhóm có sẵn (mọi GVCN, toàn bộ giáo viên), cả tổ chuyên môn, hoặc từng người. Danh sách thật được máy
// chủ chốt lúc giao (chỉ tài khoản đang hoạt động, không trùng).
export function AssigneePicker({ people, groups, value, onChange, exclude }: Props) {
  const [query, setQuery] = useState("");
  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return people.filter((p) => !exclude?.has(p.id) && (!q || p.fullName.toLowerCase().includes(q)));
  }, [people, query, exclude]);
  const picked = value.userIds?.length ?? 0;

  return (
    <fieldset className="space-y-3 rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium">Người nhận</legend>
      {groups && (
        <div className="grid gap-x-4 sm:grid-cols-2">
          {groups.groups.map((g) => (
            <Checkbox
              key={g.code}
              label={g.name}
              description={`${g.members} người`}
              checked={value.groups?.includes(g.code) ?? false}
              onChange={(e) => onChange({ ...value, groups: toggle<TaskGroup>(value.groups, g.code, e.target.checked) })}
            />
          ))}
        </div>
      )}
      {groups && groups.departments.length > 0 && (
        <div>
          <p className="text-xs font-medium text-muted">Cả tổ chuyên môn</p>
          <div className="grid gap-x-4 sm:grid-cols-2">
            {groups.departments.map((d) => (
              <Checkbox
                key={d.id}
                label={d.name}
                description={`${d.members} giáo viên`}
                checked={value.departmentIds?.includes(d.id) ?? false}
                onChange={(e) => onChange({ ...value, departmentIds: toggle(value.departmentIds, d.id, e.target.checked) })}
              />
            ))}
          </div>
        </div>
      )}
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted">Từng người {picked > 0 && `(đã chọn ${picked})`}</p>
        <Input type="search" placeholder="Tìm theo tên" value={query} onChange={(e) => setQuery(e.target.value)} aria-label="Tìm người nhận" />
        <div className="max-h-48 overflow-y-auto rounded-xl border border-border px-3">
          {shown.length === 0 && <p className="py-2 text-sm text-muted">Không có người phù hợp.</p>}
          {shown.map((p) => (
            <Checkbox
              key={p.id}
              label={p.fullName}
              checked={value.userIds?.includes(p.id) ?? false}
              onChange={(e) => onChange({ ...value, userIds: toggle(value.userIds, p.id, e.target.checked) })}
            />
          ))}
        </div>
      </div>
    </fieldset>
  );
}

export const selectionEmpty = (s: TaskAssigneeSelection) => !s.userIds?.length && !s.departmentIds?.length && !s.groups?.length;
