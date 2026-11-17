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
      <main id="noi-dung" tabIndex={-1} className={`${PUBLIC_CONTAINER} flex-1 py-8 focus:outline-none`}>
        {children}
      </main>
      <Suspense fallback={<div className="mt-16 h-64 bg-band" aria-hidden />}>
        <SiteFooter />
      </Suspense>
      <Suspense fallback={null}>
        <PublicAskSlot />
      </Suspense>
    </AssistantPageProvider>
  );
}
