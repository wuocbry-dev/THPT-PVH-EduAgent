"use client";

import { env } from "@/shared/config/env";
import { Select } from "@/shared/ui";

// Chỉ hiện khi chạy dev (NEXT_PUBLIC_DEV_AUTH=true, API bật DEV_AUTH=true): thử Trợ lý AI với vai trò khác.
const DEV_USERS = [
  { email: "", label: "Tài khoản đang đăng nhập" },
  { email: "bgh@pvh.edu.vn", label: "Ban giám hiệu" },
  { email: "bientap@pvh.edu.vn", label: "Biên tập viên" },
  { email: "gv.toan@pvh.edu.vn", label: "Giáo viên" },
];

export function DevUserPicker({ value, onChange }: { value: string; onChange: (email: string) => void }) {
  if (!env.devAuth) return null;
  return (
    <label className="flex items-center gap-2 border-b border-border px-4 py-2 text-xs text-muted">
      Thử với vai trò (dev)
      <Select dense className="w-auto" value={value} onChange={(e) => onChange(e.target.value)}>
        {DEV_USERS.map((u) => (
          <option key={u.email} value={u.email}>
            {u.label}
          </option>
        ))}
      </Select>
    </label>
  );
}
