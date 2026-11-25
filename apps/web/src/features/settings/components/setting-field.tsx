"use client";

import type { SettingDto } from "@pvh/shared";
import { Info } from "lucide-react";
import { useState } from "react";
import { formatDateTime } from "@/shared/lib/format";
import { cn, Input, Select, Switch, Textarea, TimeInput } from "@/shared/ui";
import { VISIBLE_NOTES } from "../lib/settings-layout";

export const settingId = (key: string) => `cau-hinh-${key.replaceAll(".", "-")}`;

// Khoá nhập giờ HH:mm nhưng lưu dạng chữ; khoá chữ dài.
const TIME_KEYS = new Set(["notify.quiet_start", "notify.quiet_end"]);
const LONG_TEXT_KEYS = new Set(["site.hero_tagline"]);

// Một ô cấu hình: nhãn trái, ô nhập phải, một dòng (`stacked`: nhãn trên ô, dùng khi nhiều ô cạnh nhau). Mô tả và "Sửa lần cuối"
// nằm sau nút ⓘ (vẫn gắn aria-describedby). `children` thay ô nhập mặc định (banner, danh sách khối…).
export function SettingField({
  setting,
  value,
  onChange,
  disabled,
  changed,
  error,
  stacked = false,
  children,
}: {
  setting: SettingDto;
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  changed: boolean;
  error?: string;
  stacked?: boolean;
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = settingId(setting.key);
  const hintId = `${id}-goi-y`;
  const errorId = `${id}-loi`;
  const wide = LONG_TEXT_KEYS.has(setting.key) || !!children;
  // Công tắc, số, giờ: ô nhỏ nên luôn cùng dòng với nhãn, kể cả trên điện thoại.
  const compact = setting.input === "toggle" || setting.input === "number" || setting.input === "time" || TIME_KEYS.has(setting.key);
  const describedBy = error ? `${hintId} ${errorId}` : hintId;
  const common = { id, disabled, "aria-describedby": describedBy, "aria-invalid": error ? true : undefined } as const;

  const control = children ? (
    children
  ) : setting.input === "toggle" ? (
    <Switch {...common} checked={value === "true"} onChange={(e) => onChange(String(e.target.checked))} />
  ) : setting.input === "select" ? (
    <Select {...common} dense value={value} onChange={(e) => onChange(e.target.value)} className={stacked ? "" : "w-full sm:w-64"}>
      {(setting.options ?? []).map((o) => (
        <option key={o.value} value={o.value}>
          {o.label}
        </option>
      ))}
    </Select>
  ) : setting.input === "time" || TIME_KEYS.has(setting.key) ? (
    <TimeInput id={id} dense value={value} onValueChange={onChange} disabled={disabled} aria-describedby={describedBy} className="w-24" />
  ) : LONG_TEXT_KEYS.has(setting.key) ? (
    <Textarea {...common} dense value={value} placeholder={`Mặc định: ${setting.defaultValue}`} onChange={(e) => onChange(e.target.value)} className="min-h-16" />
  ) : (
    <Input
      {...common}
      dense
      type={setting.input === "number" ? "number" : setting.input}
      value={value}
      placeholder={setting.defaultValue ? `Mặc định: ${setting.defaultValue}` : "Chưa cấu hình"}
      onChange={(e) => onChange(e.target.value)}
      className={stacked ? "" : setting.input === "number" ? "w-28 tabular-nums" : "w-full sm:w-64"}
    />
  );

  return (
    <div className={cn(stacked ? "min-w-0 space-y-1.5" : "border-b border-border py-2 last:border-b-0")} data-setting={setting.key}>
      <div className={cn(stacked || wide ? "space-y-1.5" : cn("flex items-center justify-between gap-x-4 gap-y-1", !compact && "flex-wrap"))}>
        <span className="flex min-w-0 items-center gap-1.5">
          {children ? (
            <span className="text-sm font-medium">{setting.label}</span>
          ) : (
            <label htmlFor={id} className="text-sm font-medium">
              {setting.label}
            </label>
          )}
          <button
            type="button"
            aria-expanded={open}
            aria-controls={hintId}
            aria-label={`Giải thích: ${setting.label}`}
            onClick={() => setOpen((v) => !v)}
            className={cn(
              "grid size-6 shrink-0 place-items-center pointer-coarse:size-9 rounded-full transition-colors duration-150 hover:bg-primary-soft hover:text-primary focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
              open ? "text-primary" : "text-muted",
            )}
          >
            <Info className="size-4" aria-hidden />
          </button>
          {changed && <ChangedDot label="Chưa lưu" />}
        </span>
        <div className={cn("min-w-0", !stacked && !wide && (compact ? "shrink-0" : "w-full sm:w-auto"))}>{control}</div>
      </div>
      {VISIBLE_NOTES[setting.key] && <p className="text-xs text-warning">{VISIBLE_NOTES[setting.key]}</p>}
      <p id={hintId} hidden={!open} className="mt-1 max-w-prose text-sm text-muted">
        {setting.description}
        {setting.updatedAt && (
          <span className="mt-0.5 block text-xs">
            Sửa lần cuối {formatDateTime(setting.updatedAt)}
            {setting.updatedByName ? ` bởi ${setting.updatedByName}` : ""}
          </span>
        )}
      </p>
      {error && (
        <p id={errorId} className="mt-1 text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function ChangedDot({ label, count }: { label: string; count?: number }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-warning tabular-nums">
      <span aria-hidden className="size-2 rounded-full bg-warning" />
      {count !== undefined && <span aria-hidden>{count}</span>}
      <span className="sr-only">{label}</span>
    </span>
  );
}
