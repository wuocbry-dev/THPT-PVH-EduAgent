import { PORTAL_INFO, ROLE_NAMES, type Portal } from "@pvh/shared";
import { KeyRound } from "lucide-react";
import Link from "next/link";
import { buttonStyles, Card } from "@/shared/ui";
import { getCurrentUser } from "../api/get-current-user";

// Trang tài khoản của từng cổng. Cổng học sinh không có trang "Tài khoản" riêng: thông tin nằm ở "Hồ sơ".
export function accountHref(portal: Portal): string {
  return portal === "hoc-sinh" ? `${PORTAL_INFO[portal].path}/ho-so` : `${PORTAL_INFO[portal].path}/tai-khoan`;
}

// Thông tin tài khoản đang đăng nhập (trang tài khoản của từng cổng). Đọc phiên nên phải đặt trong <Suspense>.
export async function AccountInfo({ portal }: { portal: Portal }) {
  const user = await getCurrentUser();

  return (
    <Card className="space-y-4">
      <h2 className="font-semibold text-navy">Thông tin đăng nhập</h2>
      <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-[8rem_1fr]">
        <dt className="text-muted">Họ và tên</dt>
        <dd className="font-medium">{user.fullName}</dd>
        <dt className="text-muted">Email</dt>
        <dd className="break-all">{user.email ?? "Không có (đăng nhập bằng mã)"}</dd>
        <dt className="text-muted">Vai trò</dt>
        <dd>{user.roles.map((r) => ROLE_NAMES[r]).join(", ")}</dd>
      </dl>
      <Link href={`${PORTAL_INFO[portal].path}/doi-mat-khau`} className={buttonStyles({ variant: "secondary" })}>
        <KeyRound className="size-4" aria-hidden />
        Đổi mật khẩu
      </Link>
    </Card>
  );
}
