import type { Portal } from "@pvh/shared";
import { Suspense } from "react";
import { TelegramLinkCard } from "@/features/telegram";
import { Card, PageHeader, Skeleton } from "@/shared/ui";
import { AccountInfo, accountHref } from "./account-info";
import { ChangePasswordForm } from "./change-password-form";

// Trang "Tài khoản" dùng chung cho mọi cổng có mục này (mỗi cổng một route gọi component này).
export function AccountPage({ portal }: { portal: Portal }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Tài khoản" description="Thông tin đăng nhập của bạn và liên kết với bot Telegram của trường." />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Suspense fallback={<Skeleton lines={4} />}>
          <AccountInfo portal={portal} />
        </Suspense>
        <TelegramLinkCard />
      </div>
    </div>
  );
}

// Trang "Đổi mật khẩu" dùng chung; Quay lại về trang tài khoản (học sinh: Hồ sơ).
export function ChangePasswordPage({ portal }: { portal: Portal }) {
  return (
    <div className="space-y-8">
      <PageHeader
        title="Đổi mật khẩu"
        description="Đổi xong, các phiên đăng nhập trên máy khác sẽ bị đăng xuất."
        back={{ href: accountHref(portal), label: portal === "hoc-sinh" ? "Về hồ sơ" : "Về tài khoản" }}
      />
      <Card className="max-w-md">
        <ChangePasswordForm />
      </Card>
    </div>
  );
}
