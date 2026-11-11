"use client";

import { sectionOfPath, type PortalNavItem } from "@pvh/shared";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/shared/ui";
import { navIcon } from "./nav-icons";

type Group = { heading: string | null; items: PortalNavItem[] };

// Gom các mục liên tiếp cùng `group` thành một nhóm có tiêu đề (cổng không khai nhóm thì một nhóm không tiêu đề).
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

// Danh sách mục menu đã lọc theo quyền (PortalNav ở server). Mục đang chọn: nền primary-soft + vạch trái, aria-current.
// Mỗi nhóm là một danh sách có tên (aria-labelledby) để trình đọc màn hình đọc được tiêu đề nhóm.
export function PortalNavLinks({ path, items, large }: { path: string; items: readonly PortalNavItem[]; large: boolean }) {
  const section = sectionOfPath(usePathname());

  return (
    <div className="space-y-4">
      {groupItems(items).map((group, g) => {
        const headingId = group.heading ? `nhom-menu-${g}` : undefined;
        return (
          <div key={group.heading ?? `nhom-${g}`} className="space-y-1">
            {group.heading && (
              <p id={headingId} className="px-3 pb-0.5 text-xs font-semibold text-muted">
                {group.heading}
              </p>
            )}
            <ul aria-labelledby={headingId} className="space-y-0.5">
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
