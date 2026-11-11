"use client";

import { PORTAL_INFO, sectionOfPath, type Portal } from "@pvh/shared";
import { CalendarDays, ChevronRight, Menu, X } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/shared/ui";

const COMMON_LABELS: Record<string, string> = { "tai-khoan": "Tài khoản", "doi-mat-khau": "Đổi mật khẩu" };
// Trang con dưới một mục menu (route lồng): tên hiện ở đường dẫn vị trí. "*" = đoạn động ([id], [attemptId]).
const CHILD_LABELS: Record<string, Record<string, string>> = {
  "bai-viet": { moi: "Soạn bài mới", "*": "Chi tiết bài" },
  "trac-nghiem": { "*": "Làm bài" },
};

function useTrail(portal: Portal) {
  const pathname = usePathname();
  const info = PORTAL_INFO[portal];
  const section = sectionOfPath(pathname);
  const sectionLabel = info.nav.find((n) => n.slug === section)?.label ?? COMMON_LABELS[section];
  const child = pathname.slice(info.path.length).split("/").filter(Boolean)[1];
  const childLabel = child ? (CHILD_LABELS[section]?.[child] ?? CHILD_LABELS[section]?.["*"] ?? "Chi tiết") : undefined;
  return { info, section, sectionLabel, childLabel };
}

// Tên trang hiện tại cho thanh trên của điện thoại. Đọc usePathname nên tách riêng, nằm trong <Suspense>
// (cacheComponents: hook này treo ở route có tham số động).
function CurrentPageTitle({ portal }: { portal: Portal }) {
  const { info, sectionLabel, childLabel } = useTrail(portal);
  return <>{childLabel ?? sectionLabel ?? info.name}</>;
}

// Đường dẫn vị trí tự dựng từ PORTAL_INFO: Cổng › Mục menu › Trang con. Mục chưa phải trang hiện tại là liên kết
// (về đúng trang danh sách). Trang có bộ lọc muốn "Quay lại" giữ query thì dùng PageHeader `back`.
function PortalCrumbs({ portal }: { portal: Portal }) {
  const { info, section, sectionLabel, childLabel } = useTrail(portal);
  // Cổng › Tổng quan ở trang đầu (tên cổng không trỏ về chính trang đang xem); trang khác: tên cổng dẫn về tổng quan.
  const items: { label: string; href?: string; plain?: boolean }[] = [{ label: info.name, href: section ? info.path : undefined, plain: !section }];
  if (sectionLabel) items.push({ label: sectionLabel, href: childLabel ? `${info.path}/${section}` : undefined });
  if (childLabel) items.push({ label: childLabel });
  return (
    <nav aria-label="Đường dẫn vị trí" className="min-w-0 text-sm">
      <ol className="flex min-w-0 items-center gap-1">
        {items.map((item, i) => (
          <li key={item.label} className="flex min-w-0 items-center gap-1">
            {i > 0 && <ChevronRight className="size-3.5 shrink-0 text-muted" aria-hidden />}
            {item.href ? (
              <Link href={item.href} className="truncate rounded-lg text-muted transition-colors duration-150 hover:text-primary hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
                {item.label}
              </Link>
            ) : item.plain ? (
              <span className="truncate text-muted">{item.label}</span>
            ) : (
              <span aria-current="page" className="truncate font-medium text-foreground">
                {item.label}
              </span>
            )}
          </li>
        ))}
      </ol>
    </nav>
  );
}

// Ngày hôm nay theo giờ Việt Nam ("Thứ Tư, 11/11/2026"). Chỉ vẽ ở trình duyệt (tránh lệch ngày giữa máy chủ và máy người dùng).
function TodayLabel() {
  const [text, setText] = useState("");
  useEffect(() => {
    const now = new Date();
    const weekday = new Intl.DateTimeFormat("vi-VN", { weekday: "long", timeZone: "Asia/Ho_Chi_Minh" }).format(now);
    const date = new Intl.DateTimeFormat("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Asia/Ho_Chi_Minh" }).format(now);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- đọc giờ máy người dùng một lần sau hydrate
    setText(`${weekday.charAt(0).toUpperCase()}${weekday.slice(1)}, ${date}`);
  }, []);
  if (!text) return null;
  return (
    <span className="hidden items-center gap-1.5 text-sm whitespace-nowrap text-muted lg:inline-flex">
      <CalendarDays className="size-4" aria-hidden />
      {text}
    </span>
  );
}

// Khung bố cục của mọi cổng: MỘT thanh bên duy nhất, một <main>.
// - Màn hình ≥ md: thanh bên dính (h-dvh); cột nội dung có thanh trên dính (đường dẫn vị trí, ngày hôm nay).
// - Điện thoại: thanh trên dính (☰, tên trang, avatar), thanh bên thành ngăn kéo trượt: đóng khi bấm một liên kết, Esc,
//   bấm nền; khi mở thì khoá cuộn nền và nội dung phía sau thành inert (focus không ra khỏi ngăn kéo).
// Trang trong cổng không tự vẽ <main>, khung hay khoảng đệm ngoài: chỉ <PageHeader> + các <Section>.
export function PortalFrame({
  portal,
  sidebar,
  avatar,
  children,
}: {
  portal: Portal;
  sidebar: ReactNode;
  avatar: ReactNode;
  children: ReactNode;
}) {
  const [isOpen, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const opener = toggle.current;
    closeButton.current?.focus();
    document.documentElement.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.documentElement.style.overflow = "";
      document.removeEventListener("keydown", onKey);
      opener?.focus({ preventScroll: true });
    };
  }, [isOpen]);

  const name = PORTAL_INFO[portal].name;
  return (
    <div className={cn("flex flex-1 flex-col md:flex-row", portal === "hoc-sinh" && "text-[1.0625rem]")}>
      <a
        href="#noi-dung"
        className="sr-only z-60 rounded-xl bg-surface p-3 text-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-2 focus:ring-accent"
      >
        Bỏ qua menu, tới nội dung
      </a>

      <header
        inert={isOpen}
        className="sticky top-0 z-30 flex h-14 items-center gap-2 border-b border-border bg-surface/95 px-2 backdrop-blur md:hidden print:hidden"
      >
        <button
          ref={toggle}
          type="button"
          aria-label="Mở menu"
          aria-expanded={isOpen}
          aria-controls="portal-sidebar"
          onClick={() => setOpen(true)}
          className="grid size-10 place-items-center rounded-xl text-navy hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <Menu className="size-5" aria-hidden />
        </button>
        <span className="min-w-0 flex-1 truncate font-semibold text-navy">
          <Suspense fallback={name}>
            <CurrentPageTitle portal={portal} />
          </Suspense>
        </span>
        <span className="pr-2">{avatar}</span>
      </header>

      {isOpen && <div aria-hidden className="fixed inset-0 z-40 bg-overlay md:hidden" onClick={() => setOpen(false)} />}

      <aside
        id="portal-sidebar"
        aria-label={`Thanh bên ${name}`}
        // Chọn một mục menu (hay liên kết bất kỳ) trong ngăn kéo thì đóng ngăn kéo.
        onClick={(e) => {
          if (isOpen && (e.target as Element).closest("a")) setOpen(false);
        }}
        className={cn(
          "fixed inset-y-0 left-0 z-50 flex w-72 max-w-[85vw] flex-col border-r border-border bg-surface duration-200",
          "md:visible md:sticky md:top-0 md:z-auto md:h-dvh md:w-64 md:max-w-none md:translate-x-0 md:shrink-0 print:hidden",
          // Mở: hiện ngay (để focus được nút Đóng); đóng: trượt ra rồi mới ẩn (visibility trễ theo chuyển cảnh).
          isOpen ? "visible translate-x-0 shadow-(--shadow-overlay) transition-[translate]" : "invisible -translate-x-full transition-[translate,visibility]",
        )}
      >
        <button
          ref={closeButton}
          type="button"
          aria-label="Đóng menu"
          onClick={() => setOpen(false)}
          className="absolute top-3 right-3 grid size-9 place-items-center rounded-full text-muted hover:bg-primary-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none md:hidden"
        >
          <X className="size-4" aria-hidden />
        </button>
        {sidebar}
      </aside>

      {/* min-w-0: bảng rộng (sổ điểm, thời khoá biểu) cuộn trong khung của nó thay vì đẩy cả trang tràn ngang. */}
      <div inert={isOpen} className="flex min-w-0 flex-1 flex-col">
        <div className="sticky top-0 z-20 hidden h-14 items-center justify-between gap-4 border-b border-border bg-background/90 px-8 backdrop-blur md:flex print:hidden">
          <Suspense fallback={<span className="text-sm text-muted">{name}</span>}>
            <PortalCrumbs portal={portal} />
          </Suspense>
          <TodayLabel />
        </div>
        <main id="noi-dung" tabIndex={-1} className="mx-auto w-full max-w-[88rem] flex-1 px-4 py-6 focus:outline-none md:px-8 md:py-8 print:p-0">
          {children}
        </main>
      </div>
    </div>
  );
}
