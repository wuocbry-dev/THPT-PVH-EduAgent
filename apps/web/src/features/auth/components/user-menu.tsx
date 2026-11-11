import { ROLE_NAMES, type Portal } from "@pvh/shared";
import { CircleUserRound } from "lucide-react";
import Link from "next/link";
import { ThemeToggle } from "@/shared/ui";
import { getCurrentUser } from "../api/get-current-user";
import { accountHref } from "./account-info";
import { LogoutButton } from "./logout-button";
import { Avatar } from "./user-avatar";

// Đáy thanh bên: người đang đăng nhập, nút gạt theme, Tài khoản (học sinh: Hồ sơ), Đăng xuất (có hộp xác nhận).
// Đọc phiên đăng nhập nên đặt trong <Suspense>.
export async function UserMenu({ portal }: { portal: Portal }) {
  const user = await getCurrentUser();

  return (
    <div className="space-y-3">
      <Link
        href={accountHref(portal)}
        className="flex items-center gap-3 rounded-xl p-1.5 transition-colors duration-150 hover:bg-surface-muted focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
      >
        <Avatar name={user.fullName} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium text-foreground">{user.fullName}</span>
          <span className="block truncate text-xs text-muted">{user.roles.map((r) => ROLE_NAMES[r]).join(", ")}</span>
        </span>
      </Link>
      <ThemeToggle className="w-full justify-between" />
      <div className="grid grid-cols-2 gap-1">
        <Link
          href={accountHref(portal)}
          className="inline-flex h-9 items-center justify-center gap-1.5 rounded-xl text-sm font-medium text-primary transition-colors duration-150 hover:bg-primary-soft focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
        >
          <CircleUserRound className="size-4" aria-hidden />
          {portal === "hoc-sinh" ? "Hồ sơ" : "Tài khoản"}
        </Link>
        <LogoutButton />
      </div>
    </div>
  );
}

// Avatar trên thanh trên của điện thoại (liên kết tới trang tài khoản).
export async function UserAvatarLink({ portal }: { portal: Portal }) {
  const user = await getCurrentUser();
  return (
    <Link
      href={accountHref(portal)}
      aria-label={`Tài khoản: ${user.fullName}`}
      className="block rounded-full focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
    >
      <Avatar name={user.fullName} className="size-8 text-xs" />
    </Link>
  );
}
