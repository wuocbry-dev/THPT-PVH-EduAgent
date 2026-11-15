"use client";

import type { AgentStatusDto, AssistantMode, StudyStatusDto } from "@pvh/shared";
import { MessageCircle } from "lucide-react";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { api } from "@/shared/lib/api-client";
import { useAssistantPageValue } from "@/shared/lib/assistant-page";
import { cn } from "@/shared/ui";
import { MODES } from "../config";
import { AssistantPanel } from "./assistant-panel";

// Người này dùng được trợ lý của chế độ này không (gọi một lần khi tải khung và khi mở ngăn, không gọi định kỳ).
async function usable(mode: AssistantMode): Promise<boolean> {
  try {
    if (mode === "staff") return (await api<AgentStatusDto>("/agent/status")).enabled;
    if (mode === "study") {
      const s = await api<StudyStatusDto>("/study/status");
      return s.enabled && s.blocked !== "left";
    }
    return true;
  } catch {
    return false;
  }
}

export interface AssistantBubbleProps {
  mode: AssistantMode;
  userId: string | null;
  permissions: readonly string[];
  // Đường dẫn cổng ("/bgh"…), null ở website công khai: ẩn bong bóng trên trang toàn màn hình của cùng khung.
  portalPath: string | null;
  // Chế độ khách: ô "Hỏi nhà trường" đang bật (cờ site.assistant_enabled của cấu hình công khai).
  publicEnabled?: boolean;
}

// Bước 42 – bong bóng chat ở mọi trang: nút nổi góc phải, mở ngăn bên phải (điện thoại: toàn màn hình) mà không rời trang.
// Ngăn là phần tử thường (không <dialog> modal) nên trang không bị inert; Esc đóng và trả focus về nút. Đóng ngăn không huỷ
// câu trả lời đang chạy (khung vẫn gắn, chỉ ẩn). Trang bị ẩn (Activity, đổi cổng) thì đóng ngăn. Ẩn khi in.
export function AssistantBubble(props: AssistantBubbleProps) {
  const { viewer } = useAssistantPageValue();
  // Trang công khai mở bởi người đã đăng nhập (vd. tài liệu thư viện): dùng chế độ của người đó.
  const who = props.mode === "public" && viewer ? { mode: viewer.mode, userId: viewer.userId, permissions: viewer.permissions } : props;
  const mode = who.mode;
  const config = MODES[mode];
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const [allowed, setAllowed] = useState<boolean | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  const check = useCallback(() => {
    void usable(mode).then(setAllowed);
  }, [mode]);
  useEffect(check, [check]);

  // Trang bị ẩn (Next giữ trang cũ bằng <Activity>) → đóng ngăn.
  useLayoutEffect(() => () => setOpen(false), []);

  const close = useCallback(() => {
    setOpen(false);
    buttonRef.current?.focus();
  }, []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, close]);

  const onFullPage = !!config.fullPageSlug && !!props.portalPath && pathname === `${props.portalPath}/${config.fullPageSlug}`;
  if (allowed !== true || onFullPage || (mode === "public" && !props.publicEnabled)) return null;

  return (
    <div className="print:hidden">
      {mounted && (
        <aside
          data-assistant-panel
          aria-label={config.title}
          hidden={!open}
          className="fixed inset-0 z-50 flex flex-col bg-surface md:inset-auto md:right-4 md:bottom-4 md:h-[min(42rem,calc(100dvh-2rem))] md:w-[26rem] md:overflow-hidden md:rounded-2xl md:border md:border-border md:shadow-(--shadow-card)"
        >
          <AssistantPanel mode={mode} userId={who.userId} permissions={who.permissions} variant="drawer" onClose={close} />
        </aside>
      )}
      <button
        ref={buttonRef}
        type="button"
        data-assistant-bubble
        aria-label={`Mở ${config.title}`}
        aria-expanded={open}
        onClick={() => {
          setMounted(true);
          setOpen(true);
          check();
          requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>("aside textarea")?.focus());
        }}
        className={cn(
          // Đặt cao hơn thanh nút dính cuối form (FormActions) để không che nút chính của trang.
          "fixed right-4 bottom-20 z-40 inline-flex items-center gap-2 rounded-full bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground shadow-(--shadow-card) transition-colors duration-150 hover:bg-primary-hover md:bottom-6",
          open && "hidden",
        )}
      >
        <MessageCircle className="size-5" aria-hidden />
        <span className="hidden sm:inline">{config.title}</span>
      </button>
    </div>
  );
}
