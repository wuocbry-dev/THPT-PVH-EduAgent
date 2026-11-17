import { PORTAL_INFO, type Portal } from "@pvh/shared";
import { ExternalLink } from "lucide-react";
import Link from "next/link";
import { Suspense, type ReactNode } from "react";
import { PortalAssistant } from "@/features/assistant";
import { LogoPlaceholder } from "@/features/site";
import { AssistantPageProvider } from "@/shared/lib/assistant-page";
import { Skeleton } from "@/shared/ui";
import { PortalDot } from "./portal-dot";
import { PortalFrame } from "./portal-frame";
import { PortalNav } from "./portal-nav";
import { PasswordChangeGuard } from "./password-change-guard";
import { PortalSwitcher } from "./portal-switcher";
import { SessionWatch } from "./session-watch";
import { UserAvatarLink, UserMenu } from "./user-menu";

// Khung dùng chung của mọi cổng: thanh bên dính gồm tên trường + tên cổng ở trên, menu cuộn riêng ở giữa, người dùng +
// nút gạt theme + Tài khoản + Đăng xuất ghim ở đáy. Proxy đã chặn người chưa đăng nhập hoặc sai cổng trước khi tới đây.
export function PortalShell({ portal, children }: { portal: Portal; children: ReactNode }) {
  const info = PORTAL_INFO[portal];

  return (
    // Bước 42: ngữ cảnh trang dùng chung giữa trang đang xem và bong bóng chat.
    <AssistantPageProvider>
    <PortalFrame
      portal={portal}
      avatar={
        <Suspense fallback={<span className="block size-8 rounded-full bg-primary-soft" aria-hidden />}>
          <UserAvatarLink portal={portal} />
        </Suspense>
      }
      sidebar={
        <>
          <div className="space-y-3 border-b border-border px-4 pt-4 pb-4">
            {/* Trang công khai mở ở THẺ MỚI: thẻ cổng đang làm dở giữ nguyên; cookie phiên dùng chung nên thẻ mới vẫn đăng
                nhập (header công khai hiện "Vào cổng"), không phải đăng nhập lại. */}
            <a
              href="/"
              target="_blank"
              rel="noopener"
              className="group flex items-center gap-2.5 rounded-xl text-navy focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
              title="Mở trang công khai của trường ở thẻ mới"
            >
              <LogoPlaceholder className="size-9" />
              <span className="min-w-0 flex-1 text-sm leading-tight font-semibold">
                THPT Phan Văn Hớn
                <span className="block text-xs font-normal text-muted">Cổng nội bộ</span>
              </span>
              <ExternalLink className="size-4 shrink-0 text-muted transition-colors duration-150 group-hover:text-primary" aria-hidden />
              <span className="sr-only">(mở trang công khai ở thẻ mới)</span>
            </a>
            <Link
              href={info.path}
              className="flex items-center gap-2.5 rounded-xl bg-surface-muted px-3 py-2 font-semibold text-navy transition-colors duration-150 hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
            >
              <PortalDot portal={portal} />
              {info.name}
            </Link>
            <Suspense fallback={null}>
              <PortalSwitcher portal={portal} />
            </Suspense>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-3 [scrollbar-width:thin]">
            <Suspense fallback={<Skeleton lines={8} className="px-3 pt-2" label="Đang tải menu…" />}>
              <PortalNav portal={portal} />
            </Suspense>
          </div>
          <div className="border-t border-border p-3">
            <Suspense fallback={<Skeleton lines={2} />}>
              <UserMenu portal={portal} />
            </Suspense>
          </div>
        </>
      }
    >
      <SessionWatch />
      <Suspense fallback={null}>
        <PasswordChangeGuard portal={portal} />
      </Suspense>
      {children}
      <Suspense fallback={null}>
        <PortalAssistant portal={portal} />
      </Suspense>
    </PortalFrame>
    </AssistantPageProvider>
  );
}
