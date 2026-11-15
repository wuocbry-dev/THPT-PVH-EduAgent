import { PORTAL_INFO, type Portal } from "@pvh/shared";
import { Suspense } from "react";
import { BriefSettingsCard, TaskDigestCard } from "@/features/agent";
import { NotifySettingsCard } from "@/features/notify-email";
import { TelegramLinkCard } from "@/features/telegram";
import { Alert, Card, PageHeader, Skeleton } from "@/shared/ui";
import { getCurrentUser } from "../api/get-current-user";
import { AccountInfo, accountHref } from "./account-info";
import { ChangePasswordForm } from "./change-password-form";

// Trang "Tài khoản" dùng chung cho mọi cổng có mục này (mỗi cổng một route gọi component này).
export function AccountPage({ portal }: { portal: Portal }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Tài khoản" description="Thông tin đăng nhập, liên kết với bot Telegram, nhận thông báo qua email và bản tin sáng." />
      <div className="grid items-start gap-6 lg:grid-cols-2">
        <Suspense fallback={<Skeleton lines={4} />}>
          <AccountInfo portal={portal} />
        </Suspense>
        <TelegramLinkCard />
        <NotifySettingsCard student={portal === "hoc-sinh"} />
        {/* Bước 38: bản tin sáng chỉ cho nhân sự (học sinh không có). */}
        {portal !== "hoc-sinh" && <BriefSettingsCard />}
        {portal !== "hoc-sinh" && <TaskDigestCard />}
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
        <Suspense fallback={<ChangePasswordForm />}>
          <RequiredAwareForm portal={portal} />
        </Suspense>
      </Card>
    </div>
  );
}

// Bước 36: quản trị vừa đặt mật khẩu hộ → giải thích vì sao phải đổi; đổi xong tải lại trang chủ của cổng.
async function RequiredAwareForm({ portal }: { portal: Portal }) {
  const me = await getCurrentUser().catch(() => null);
  if (!me?.mustChangePassword) return <ChangePasswordForm />;
  return (
    <div className="space-y-4">
      <Alert tone="warning" title="Bạn cần đổi mật khẩu trước khi tiếp tục">
        Quản trị vừa đặt lại mật khẩu cho tài khoản của bạn, nên người khác có thể đã biết mật khẩu này. Hãy nhập mật khẩu quản trị
        đã báo ở ô &ldquo;Mật khẩu hiện tại&rdquo; rồi đặt mật khẩu mới chỉ mình bạn biết.
      </Alert>
      <ChangePasswordForm afterChange={PORTAL_INFO[portal].path} />
    </div>
  );
}
