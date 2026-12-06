"use client";

import { sectionOfPath, type PortalNavItem } from "@pvh/shared";
import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useMemo, useSyncExternalStore } from "react";
import { cn } from "@/shared/ui";
import { navIcon } from "./nav-icons";

type Group = { heading: string | null; items: PortalNavItem[] };

// Gom các mục liên tiếp cùng `group` thành một nhóm có tiêu đề (mục không nhóm – trang tổng quan – thành nhóm không tiêu đề).
function groupItems(items: readonly PortalNavItem[]): Group[] {
  const groups: Group[] = [];
  for (const item of items) {
    const heading = item.group ?? null;
    const last = groups.at(-1);
    if (last && last.heading === heading) last.items.push(item);
    else groups.push({ heading, items: [item] });
  }
  return groups;
}

// ── Nhóm đang thu (bước 56): localStorage `pvh-nav-collapsed:<cổng>` = mảng tên nhóm. Đọc bằng useSyncExternalStore, snapshot
// phía server = "không nhóm nào thu" (không lệch hydrate); sự kiện `storage` giữ các tab khớp nhau, sự kiện riêng cho tab này.
const CHANGE_EVENT = "pvh-nav-collapsed";
const storageKey = (portal: string) => `pvh-nav-collapsed:${portal}`;

function readRaw(key: string): string {
  try {
    return window.localStorage.getItem(key) ?? "[]";
  } catch {
    return "[]";
  }
}

function subscribe(onChange: () => void): () => void {
  window.addEventListener("storage", onChange);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function parseCollapsed(raw: string): Set<string> {
  try {
    const value: unknown = JSON.parse(raw);
    return new Set(Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []);
  } catch {
    return new Set();
  }
}

function useCollapsedGroups(portal: string) {
  const key = storageKey(portal);
  const raw = useSyncExternalStore(subscribe, () => readRaw(key), () => "[]");
  const collapsed = useMemo(() => parseCollapsed(raw), [raw]);
  const toggle = useCallback(
    (heading: string, known: readonly string[]) => {
      const next = new Set([...parseCollapsed(readRaw(key))].filter((h) => known.includes(h))); // bỏ tên nhóm cũ không còn
      if (next.has(heading)) next.delete(heading);
      else next.add(heading);
      try {
        window.localStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        // Trình duyệt chặn lưu trữ: không nhớ được lựa chọn, menu vẫn mở như mặc định.
      }
      window.dispatchEvent(new Event(CHANGE_EVENT));
    },
    [key],
  );
  return { collapsed, toggle };
}

// Danh sách mục menu đã lọc theo quyền (PortalNav ở server). Mục đang chọn: nền primary-soft + vạch trái, aria-current.
// Mỗi nhóm có nút tiêu đề thu/mở (aria-expanded, aria-controls); danh sách có tên (aria-labelledby). Nhóm chứa trang đang
// mở luôn hiện mở (không ghi đè lựa chọn đã lưu). Nhóm thu thì ẩn hẳn danh sách (không còn trong thứ tự Tab).
export function PortalNavLinks({ path, items, large }: { path: string; items: readonly PortalNavItem[]; large: boolean }) {
  const section = sectionOfPath(usePathname());
  const portal = path.replace(/^\//, "");
  const { collapsed, toggle } = useCollapsedGroups(portal);
  const groups = groupItems(items);
  const headings = groups.flatMap((g) => (g.heading ? [g.heading] : []));

  return (
    <div className="space-y-3">
      {groups.map((group, g) => {
        const headingId = group.heading ? `nhom-menu-${portal}-${g}` : undefined;
        const listId = `danh-sach-menu-${portal}-${g}`;
        const holdsCurrent = group.items.some((i) => i.slug === section);
        const open = !group.heading || holdsCurrent || !collapsed.has(group.heading);
        return (
          <div key={group.heading ?? `nhom-${g}`} className="space-y-1">
            {group.heading && (
              <button
                type="button"
                id={headingId}
                aria-expanded={open}
                aria-controls={listId}
                onClick={() => toggle(group.heading!, headings)}
                className={cn(
                  "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-1 text-left font-semibold text-muted transition-colors duration-150 hover:text-foreground",
                  "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                  large ? "text-sm" : "text-xs",
                )}
              >
                {group.heading}
                <ChevronDown aria-hidden className={cn("size-3.5 shrink-0 transition-transform duration-150 motion-reduce:transition-none", !open && "-rotate-90")} />
              </button>
            )}
            <ul id={listId} aria-labelledby={headingId} hidden={!open} className="space-y-0.5">
              {group.items.map((item) => {
                const active = item.slug === section;
                const Icon = navIcon(item.slug);
                return (
                  <li key={item.slug}>
                    <Link
                      href={item.slug ? `${path}/${item.slug}` : path}
                      aria-current={active ? "page" : undefined}
                      className={cn(
                        "relative flex min-h-10 items-center gap-2.5 rounded-xl px-3 py-2 font-medium transition-colors duration-150",
                        "focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
                        large ? "text-base" : "text-sm",
                        active
                          ? "bg-primary-soft text-primary before:absolute before:inset-y-2 before:left-0 before:w-1 before:rounded-full before:bg-primary"
                          : "text-foreground hover:bg-surface-muted hover:text-primary",
                      )}
                    >
                      <Icon className={cn("size-4 shrink-0", active ? "text-primary" : "text-muted")} aria-hidden />
                      {item.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        );
      })}
    </div>
  );
}
