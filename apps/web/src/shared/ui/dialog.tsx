"use client";

import { X } from "lucide-react";
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { cn } from "./cn";

// Hộp thoại dùng <dialog> gốc mở bằng showModal(): phần còn lại của trang thành inert (focus không ra ngoài được),
// Esc đóng hộp, có aria-modal. Mở ra thì focus nút có data-autofocus (không có thì phần tử đầu tiên); đóng xong trả focus
// về phần tử đã mở hộp.
const SIZES = {
  sm: "w-[min(26rem,calc(100vw-2rem))]",
  md: "w-[min(32rem,calc(100vw-2rem))]",
  lg: "w-[min(56rem,calc(100vw-2rem))]",
} as const;

export function Dialog({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = "md",
  className,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  footer?: ReactNode;
  // sm: hộp xác nhận; md: biểu mẫu ngắn; lg: biểu mẫu/xem trước dài (phần thân tự cuộn, tiêu đề và nút đứng yên).
  size?: "sm" | "md" | "lg";
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const titleId = useId();
  const descId = useId();

  // useLayoutEffect + cleanup: khi Next ẩn trang bằng <Activity> (cacheComponents giữ trang cũ khi chuyển trang), cleanup
  // đóng hộp ngay. Nếu không, <dialog> modal vẫn nằm ở lớp trên cùng và làm cả trang mới thành inert (không bấm được gì).
  // Trang hiện lại mà `open` vẫn true thì effect chạy lại và mở hộp như cũ.
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      dialog.querySelector<HTMLElement>("[data-autofocus]")?.focus();
      document.documentElement.style.overflow = "hidden";
    } else if (!open && dialog.open) {
      dialog.close();
    }
    return () => {
      if (dialog.open) dialog.close();
      document.documentElement.style.overflow = "";
    };
  }, [open]);

  // Khi hộp đóng (nút, Esc, bấm nền): mở khoá cuộn và trả focus.
  function restore() {
    document.documentElement.style.overflow = "";
    const el = opener.current;
    if (el instanceof HTMLElement && el.isConnected) el.focus();
  }

  return (
    <dialog
      ref={ref}
      aria-modal="true"
      aria-labelledby={titleId}
      aria-describedby={description ? descId : undefined}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClose={restore}
      onClick={(e) => {
        // Bấm vào nền (ngoài khung nội dung) thì đóng.
        if (e.target === ref.current) onClose();
      }}
      className={cn(
        "m-auto max-h-[calc(100dvh-2rem)] rounded-2xl border border-border bg-surface p-0 text-foreground shadow-(--shadow-overlay) backdrop:bg-overlay open:flex open:flex-col",
        SIZES[size],
        className,
      )}
    >
      <div className="flex items-start gap-3 border-b border-border px-5 py-4">
        <h2 id={titleId} className="flex-1 text-lg font-semibold text-navy">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          aria-label="Đóng"
          className="-mr-1 grid size-9 place-items-center rounded-full text-muted transition-colors duration-150 hover:bg-primary-soft hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4">
        {description && (
          <div id={descId} className="text-sm whitespace-pre-line text-muted">
            {description}
          </div>
        )}
        {children}
      </div>
      {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border bg-surface-muted px-5 py-3">{footer}</div>}
    </dialog>
  );
}
