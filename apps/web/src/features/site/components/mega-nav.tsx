"use client";

import { ChevronDown } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState, type FocusEvent, type PointerEvent, type ReactNode } from "react";
import { cn } from "@/shared/ui";
import { isActiveItem, navLinkClass, PUBLIC_CONTAINER, PUBLIC_NAV, type PublicNavId, type PublicNavItem } from "./public-nav";

// Bước 57 – menu ngang (≥ xl) có hộp thả xuống rộng hết khung trang (mẫu disclosure, KHÔNG role="menu").
// Nội dung hộp do server dựng sẵn (`panels`, đọc dữ liệu qua `use cache` trong <Suspense>); ở đây chỉ lo đóng/mở:
// - rê chuột (chỉ pointerType "mouse"): mở sau OPEN_DELAY, đã có hộp mở thì chuyển ngay, rời mục + hộp thì đóng sau CLOSE_DELAY;
// - nút ▾ (bấm, Enter/Space, chạm): mở/đóng; Esc đóng và trả focus về ▾; bấm ra ngoài, focus rời mục, bấm liên kết → đóng.
// Hộp đang đóng dùng `hidden` (display: none): không nhận Tab, trình đọc màn hình bỏ qua, ảnh lazy trong hộp chưa tải.
// Hộp `absolute inset-x-0 top-full` theo <header> dính (khối chứa) – mục và <nav> không được `relative`.
// usePathname chỉ đọc trong NavItemLink (component nhỏ, <Suspense> riêng), không đọc ở MegaNav.

const OPEN_DELAY = 120;
const CLOSE_DELAY = 200;
const panelId = (id: PublicNavId) => `hop-menu-${id}`;

function NavItemLinkActive({ item, onNavigate }: { item: PublicNavItem; onNavigate: () => void }) {
  const active = isActiveItem(item, usePathname());
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} className={navLinkClass(active)} onClick={onNavigate}>
      {item.label}
    </Link>
  );
}

function NavItemLink({ item, onNavigate }: { item: PublicNavItem; onNavigate: () => void }) {
  return (
    <Suspense
      fallback={
        <Link href={item.href} className={navLinkClass(false)} onClick={onNavigate}>
          {item.label}
        </Link>
      }
    >
      <NavItemLinkActive item={item} onNavigate={onNavigate} />
    </Suspense>
  );
}

export function MegaNav({ panels }: { panels: Partial<Record<PublicNavId, ReactNode>> }) {
  const [openId, setOpenId] = useState<PublicNavId | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const openTimer = useRef<number | undefined>(undefined);
  const closeTimer = useRef<number | undefined>(undefined);
  const buttons = useRef<Partial<Record<PublicNavId, HTMLButtonElement | null>>>({});
  const items = PUBLIC_NAV.filter((item) => item.desktop !== false);

  const clearTimers = useCallback(() => {
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
  }, []);
  const close = useCallback(() => {
    clearTimers();
    setOpenId(null);
  }, [clearTimers]);

  useEffect(() => clearTimers, [clearTimers]);

  useEffect(() => {
    if (!openId) return;
    const onPointer = (e: globalThis.PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const id = openId;
      close();
      buttons.current[id]?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [openId, close]);

  function enter(id: PublicNavId, e: PointerEvent) {
    if (e.pointerType !== "mouse" || !panels[id]) return;
    clearTimers();
    if (openId) setOpenId(id);
    else openTimer.current = window.setTimeout(() => setOpenId(id), OPEN_DELAY);
  }
  function leave(e: PointerEvent) {
    if (e.pointerType !== "mouse") return;
    window.clearTimeout(openTimer.current);
    window.clearTimeout(closeTimer.current);
    closeTimer.current = window.setTimeout(() => setOpenId(null), CLOSE_DELAY);
  }
  // Focus rời khỏi mục cùng hộp của nó (Tab ra ngoài) thì đóng.
  function blur(id: PublicNavId, e: FocusEvent<HTMLDivElement>) {
    if (openId === id && !e.currentTarget.contains(e.relatedTarget as Node | null)) close();
  }

  return (
    <div ref={root} className="flex items-stretch">
      {items.map((item) => {
        const panel = panels[item.id];
        const open = openId === item.id;
        return (
          <div
            key={item.id}
            data-open={open || undefined}
            className="group/nav flex h-16 items-center"
            onPointerEnter={(e) => enter(item.id, e)}
            onPointerLeave={leave}
            onBlur={(e) => blur(item.id, e)}
          >
            <NavItemLink item={item} onNavigate={close} />
            {panel && (
              <>
                <button
                  ref={(el) => {
                    buttons.current[item.id] = el;
                  }}
                  type="button"
                  aria-expanded={open}
                  aria-controls={panelId(item.id)}
                  aria-label={`Mở thông tin ${item.label}`}
                  onClick={() => {
                    clearTimers();
                    setOpenId(open ? null : item.id);
                  }}
                  className="-ml-1.5 grid size-6 place-items-center rounded-md text-muted transition-colors duration-150 group-data-open/nav:text-primary hover:bg-surface-muted hover:text-primary focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                >
                  <ChevronDown className={cn("size-3.5 transition-transform duration-150 motion-reduce:transition-none", open && "rotate-180")} aria-hidden />
                </button>
                <div
                  id={panelId(item.id)}
                  hidden={!open}
                  onClick={(e) => {
                    if ((e.target as Element).closest("a")) close();
                  }}
                  className="absolute inset-x-0 top-full z-50 max-h-[calc(100dvh-4rem)] overflow-y-auto border-b border-border bg-surface text-foreground shadow-(--shadow-overlay) transition-[opacity,translate] duration-150 ease-out starting:-translate-y-1 starting:opacity-0 motion-reduce:transition-none"
                >
                  <div className={PUBLIC_CONTAINER}>{panel}</div>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
