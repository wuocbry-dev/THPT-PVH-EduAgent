import { PORTAL_INFO, primaryPortal, type AuthMeDto } from "@pvh/shared";
import { cookies } from "next/headers";
import { cache } from "react";
import { apiFetch } from "@/shared/lib/api-client";
import { ACCESS_COOKIE, REFRESH_COOKIE } from "../config";

export type HeaderSession =
  | { kind: "guest" }
  // Đã đăng nhập, access token còn dùng được: hiện tên và lối vào cổng.
  | { kind: "user"; fullName: string; portalPath: string; portalName: string }
  // Access token đã hết nhưng còn refresh token: bấm "Tiếp tục" → /dang-nhap, proxy tự làm mới phiên và đưa vào cổng.
  | { kind: "resume" };

// Phiên đăng nhập cho header trang công khai (đọc cookies() nên phải nằm trong <Suspense>). Không có cookie phiên thì
// không gọi API (khách không tạo request nào). Không bao giờ chuyển hướng hay xoá cookie: chỉ để hiển thị; API vẫn là chốt
// chặn. `cache` gộp các lần gọi trong cùng một lượt render (menu ngang và ngăn kéo điện thoại dùng chung).
export const getHeaderSession = cache(async (): Promise<HeaderSession> => {
  const jar = await cookies();
  const hasAccess = jar.has(ACCESS_COOKIE);
  const hasRefresh = jar.has(REFRESH_COOKIE);
  if (!hasAccess && !hasRefresh) return { kind: "guest" };
  if (hasAccess) {
    try {
      const res = await apiFetch("/auth/me", { headers: { Cookie: jar.toString() }, cache: "no-store" });
      if (res.ok) {
        const me = (await res.json()) as AuthMeDto;
        const portal = primaryPortal(me.roles);
        if (portal) return { kind: "user", fullName: me.fullName, portalPath: PORTAL_INFO[portal].path, portalName: PORTAL_INFO[portal].name };
      }
    } catch {
      // API tạm không truy cập được: không kết luận, xử lý như dưới.
    }
  }
  return hasRefresh ? { kind: "resume" } : { kind: "guest" };
});
