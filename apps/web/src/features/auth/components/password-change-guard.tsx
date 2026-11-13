import { PORTAL_INFO, type Portal } from "@pvh/shared";
import { getCurrentUser } from "../api/get-current-user";
import { PasswordChangeRedirect } from "./password-change-redirect";

// Bước 36: quản trị vừa đặt mật khẩu hộ → mọi trang trong cổng chuyển tới trang Đổi mật khẩu (API cũng chặn 403).
// Đọc phiên đăng nhập nên đặt trong <Suspense>.
export async function PasswordChangeGuard({ portal }: { portal: Portal }) {
  const me = await getCurrentUser().catch(() => null);
  if (!me?.mustChangePassword) return null;
  return <PasswordChangeRedirect target={`${PORTAL_INFO[portal].path}/doi-mat-khau`} />;
}
