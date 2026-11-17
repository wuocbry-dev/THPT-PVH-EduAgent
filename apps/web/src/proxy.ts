import type { NextRequest } from "next/server";
import { LOGIN_PATH } from "@/features/auth/config";
import { authProxy, loginPageProxy } from "@/features/auth/proxy";

export function proxy(request: NextRequest) {
  // Trang đăng nhập: còn phiên thì vào thẳng cổng, không bắt đăng nhập lại.
  if (request.nextUrl.pathname === LOGIN_PATH) return loginPageProxy(request);
  return authProxy(request);
}

// Khớp danh sách cổng trong @pvh/shared (PORTALS) + trang đăng nhập.
export const config = {
  matcher: ["/admin/:path*", "/bgh/:path*", "/bien-tap/:path*", "/thu-thu/:path*", "/giao-vien/:path*", "/hoc-sinh/:path*", "/dang-nhap"],
};
