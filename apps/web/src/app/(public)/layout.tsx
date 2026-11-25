import { Suspense } from "react";
import { HeaderAccount, HeaderAccountFallback } from "@/features/auth";
import { PUBLIC_CONTAINER, PublicAskSlot, SiteFooter, SiteHeader } from "@/features/site";
import { AssistantPageProvider } from "@/shared/lib/assistant-page";

export default function PublicLayout({ children }: LayoutProps<"/">) {
  return (
    <AssistantPageProvider>
      <a
        href="#noi-dung"
        className="sr-only z-50 rounded-xl bg-surface p-3 text-primary focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:ring-2 focus:ring-accent"
      >
        Bỏ qua điều hướng
      </a>
      {/* Khối tài khoản đọc phiên (cookie) nên nằm trong <Suspense>: phần còn lại của trang vẫn prerender/cache như cũ. */}
      <SiteHeader
        account={
          <Suspense fallback={<HeaderAccountFallback />}>
            <HeaderAccount />
          </Suspense>
        }
      />
      {/* Bước 49: khung bọc có container-type (lớp @container) để banner trang chủ trải hết bề ngang bằng .full-bleed (100cqi,
          không dính thanh cuộn). Khung nhận flex-1 thay <main> để chân trang vẫn ở dưới cùng khi trang ngắn. container-type
          bật layout containment: trong <main> không dùng position: fixed (lớp phủ dùng <dialog>/popover, nằm ở top layer). */}
      <div className="@container flex-1">
        <main id="noi-dung" tabIndex={-1} className={`${PUBLIC_CONTAINER} py-8 focus:outline-none`}>
          {children}
        </main>
      </div>
      <Suspense fallback={<div className="mt-16 h-64 bg-band" aria-hidden />}>
        <SiteFooter />
      </Suspense>
      <Suspense fallback={null}>
        <PublicAskSlot />
      </Suspense>
    </AssistantPageProvider>
  );
}
