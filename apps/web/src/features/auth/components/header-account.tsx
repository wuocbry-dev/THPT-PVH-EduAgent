import { LayoutDashboard, LogIn } from "lucide-react";
import Link from "next/link";
import { buttonStyles, Skeleton } from "@/shared/ui";
import { getHeaderSession } from "../api/header-session";
import { LOGIN_PATH } from "../config";
import { Avatar } from "./user-avatar";

// Khối tài khoản trong menu "Xem thêm" và ngăn kéo điện thoại của trang công khai. Người đã đăng nhập (kể cả mở trang
// công khai ở thẻ mới từ cổng) thấy tên và nút vào thẳng cổng, không phải đăng nhập lại. Đọc phiên nên đặt trong <Suspense>.
export async function HeaderAccount() {
  const session = await getHeaderSession();

  if (session.kind === "user") {
    return (
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <Avatar name={session.fullName} />
          <span className="min-w-0">
            <span className="block truncate text-sm font-medium text-foreground">{session.fullName}</span>
            <span className="block truncate text-xs text-muted">Đang đăng nhập</span>
          </span>
        </div>
        <Link href={session.portalPath} className={buttonStyles({ full: true })}>
          <LayoutDashboard className="size-4" aria-hidden />
          Vào cổng {session.portalName}
        </Link>
      </div>
    );
  }

  if (session.kind === "resume") {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted">Bạn vẫn đang đăng nhập trên trình duyệt này.</p>
        <Link href={LOGIN_PATH} className={buttonStyles({ full: true })}>
          <LayoutDashboard className="size-4" aria-hidden />
          Tiếp tục vào cổng
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <Link href={LOGIN_PATH} className={buttonStyles({ full: true })}>
        <LogIn className="size-4" aria-hidden />
        Đăng nhập
      </Link>
      <p className="text-center text-sm text-muted">
        Lần đầu dùng?{" "}
        <Link href="/kich-hoat" className="font-medium text-primary underline">
          Kích hoạt tài khoản
        </Link>
      </p>
    </div>
  );
}

export function HeaderAccountFallback() {
  return <Skeleton lines={2} label="Đang tải tài khoản…" />;
}
