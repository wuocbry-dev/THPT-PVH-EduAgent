"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";

// Component nhỏ (usePathname đặt trong <Suspense>): đang ở trang khác thì tải lại thẳng trang đổi mật khẩu.
export function PasswordChangeRedirect({ target }: { target: string }) {
  const pathname = usePathname();
  useEffect(() => {
    if (pathname !== target) window.location.replace(target);
  }, [pathname, target]);
  return null;
}
