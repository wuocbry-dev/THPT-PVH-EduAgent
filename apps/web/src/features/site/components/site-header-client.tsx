"use client";

import { Menu, UserRound, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { cn, ThemeToggle } from "@/shared/ui";
import { isActiveItem, navLinkClass, PUBLIC_NAV, type PublicNavItem } from "./public-nav";

// Bấm một liên kết trong menu thì đóng menu (khối tài khoản là Server Component nên không nhận onClick riêng).
const isLinkClick = (e: MouseEvent<HTMLElement>): boolean => !!(e.target as Element).closest("a");

// Nút "Xem thêm" (≥ xl): gộp tài khoản (Đăng nhập, hoặc Vào cổng khi đã đăng nhập) và giao diện sáng/tối vào một menu
// thả xuống. Esc hoặc bấm ra ngoài thì đóng; đóng bằng Esc trả focus về nút. Màn hình nhỏ dùng ngăn kéo ☰ (MobileNav).
export function AccountMenu({ account }: { account: ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (e: PointerEvent) => {
      if (!box.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      button.current?.focus();
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  return (
    <div ref={box} className="relative hidden xl:block">
      <button
        ref={button}
        type="button"
        aria-label="Xem thêm: tài khoản và giao diện"
        aria-expanded={open}
        aria-controls="menu-xem-them"
        title="Xem thêm"
        onClick={() => setOpen((v) => !v)}
        className={cn(
          "flex h-10 items-center gap-2 rounded-full border bg-surface pr-1 pl-3 text-navy transition-[border-color,box-shadow] duration-150 hover:shadow-(--shadow-card) focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none",
          open ? "border-border-strong shadow-(--shadow-card)" : "border-border",
        )}
      >
        <Menu className="size-4" aria-hidden />
        <span className="grid size-8 place-items-center rounded-full bg-primary text-primary-foreground">
          <UserRound className="size-4" aria-hidden />
        </span>
      </button>
      <div
        id="menu-xem-them"
        hidden={!open}
        onClick={(e) => {
          if (isLinkClick(e)) setOpen(false);
        }}
        className="absolute top-full right-0 z-50 mt-2 w-72 space-y-4 rounded-2xl border border-border bg-surface p-4 text-foreground shadow-(--shadow-overlay)"
      >
        {account}
        <div className="space-y-2 border-t border-border pt-3">
          <p className="text-xs font-medium text-muted">Giao diện</p>
          <ThemeToggle className="w-full justify-between" />
        </div>
      </div>
    </div>
  );
}

// Vỏ <header> dính: thêm bóng khi trang đã cuộn.
export function HeaderShadow({ children }: { children: ReactNode }) {
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 4);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);
  return (
    <header
      className={cn(
        "sticky top-0 z-40 border-b bg-surface/90 backdrop-blur transition-[border-color,box-shadow] duration-200 print:static",
        scrolled ? "border-border shadow-(--shadow-card)" : "border-border/60",
      )}
    >
      {children}
    </header>
  );
}

// Một mục của ngăn kéo điện thoại: tên + một dòng mô tả (vùng bấm ≥ 44px). Không có hộp dữ liệu (bước 57).
function DrawerLink({ item, active, onNavigate }: { item: PublicNavItem; active: boolean; onNavigate?: () => void }) {
  return (
    <Link
      href={item.href}
      aria-current={active ? "page" : undefined}
      className={cn(navLinkClass(active, true), "flex-col items-start justify-center gap-0.5 py-2")}
      onClick={onNavigate}
    >
      <span>{item.label}</span>
      {/* navLinkClass có whitespace-nowrap: mô tả tự xuống dòng khi ngăn kéo hẹp. */}
      <span className="text-xs font-normal whitespace-normal text-muted">{item.description}</span>
    </Link>
  );
}

// Menu dọc có tô mục đang mở (đọc usePathname: đặt trong <Suspense>). Gồm cả Trang chủ (không có trên menu ngang).
function DrawerLinks({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  return PUBLIC_NAV.map((item) => <DrawerLink key={item.id} item={item} active={isActiveItem(item, pathname)} onNavigate={onNavigate} />);
}

// Ngăn kéo menu cho màn hình nhỏ (< xl) bằng <dialog> gốc mở với showModal(): phần còn lại của trang thành inert,
// Esc đóng. Cũng đóng khi chọn mục hoặc bấm nền; khoá cuộn nền khi mở, đóng xong trả focus về nút ☰.
export function MobileNav({ account }: { account: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);

  function open() {
    dialog.current?.showModal();
    document.documentElement.style.overflow = "hidden";
  }
  const close = () => dialog.current?.close();

  return (
    <div className="xl:hidden">
      <button
        ref={toggle}
        type="button"
        aria-label="Mở menu"
        aria-haspopup="dialog"
        aria-controls="menu-dien-thoai"
        onClick={open}
        className="grid size-10 place-items-center rounded-xl text-navy hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <Menu className="size-5" aria-hidden />
      </button>
      <dialog
        ref={dialog}
        id="menu-dien-thoai"
        aria-modal="true"
        aria-label="Menu chính"
        onClose={() => {
          document.documentElement.style.overflow = "";
          toggle.current?.focus({ preventScroll: true });
        }}
        onClick={(e) => {
          if (e.target === dialog.current) close();
        }}
        className="fixed inset-y-0 right-0 left-auto m-0 h-dvh max-h-none w-72 max-w-[85vw] border-l border-border bg-surface p-0 text-foreground shadow-(--shadow-overlay) backdrop:bg-overlay"
      >
        <div className="flex h-full flex-col gap-4 overflow-y-auto p-4">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-navy">Menu</span>
            <button
              type="button"
              aria-label="Đóng menu"
              onClick={close}
              className="grid size-9 place-items-center rounded-full text-muted hover:bg-primary-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <X className="size-4" aria-hidden />
            </button>
          </div>
          <nav aria-label="Menu chính (điện thoại)" className="flex flex-col gap-0.5">
            <Suspense fallback={PUBLIC_NAV.map((item) => <DrawerLink key={item.id} item={item} active={false} onNavigate={close} />)}>
              <DrawerLinks onNavigate={close} />
            </Suspense>
          </nav>
          <div className="mt-auto space-y-3 border-t border-border pt-4" onClick={(e) => {
              if (isLinkClick(e)) close();
            }}
          >
            <ThemeToggle className="w-full justify-between" />
            {account}
          </div>
        </div>
      </dialog>
    </div>
  );
}
