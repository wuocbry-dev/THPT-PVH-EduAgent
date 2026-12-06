"use client";

import type { SocialAccountDto } from "@pvh/shared";
import { useState, type FormEvent } from "react";
import { ApiError } from "@/shared/lib/api-client";
import { formatDateTime } from "@/shared/lib/format";
import { errorText, useData } from "@/shared/lib/use-data";
import { Alert, Badge, Button, DataState, Field, Input, PasswordInput, Section, useConfirm, usePrompt, useToast } from "@/shared/ui";
import { checkFacebook, connectFacebook, disconnectFacebook, getSocialAccounts } from "../api/social-api";

const STEPS = [
  "Vào Meta Business (business.facebook.com) bằng tài khoản quản lý Fanpage của trường, tạo Business Portfolio nếu chưa có.",
  "Ở developers.facebook.com tạo ứng dụng loại Business, gắn vào Business Portfolio của trường.",
  "Trong Cài đặt doanh nghiệp → Người dùng hệ thống: tạo một người dùng hệ thống (vai trò Quản trị viên).",
  "Giao Fanpage của trường và ứng dụng vừa tạo cho người dùng hệ thống (quyền quản lý đầy đủ trang).",
  "Bấm “Tạo mã”, chọn ứng dụng, chọn quyền pages_manage_posts, pages_read_engagement, pages_show_list, thời hạn “Không bao giờ”.",
  "Ứng dụng ở chế độ phát triển vẫn đăng được lên trang do chính doanh nghiệp quản lý để thử. Khi chuyển Live cần URL chính sách quyền riêng tư, có thể bị yêu cầu xác minh doanh nghiệp.",
  "Lấy Page ID ở trang Fanpage → Giới thiệu → Minh bạch trang (hoặc Cài đặt trang), dán Page ID và mã vào form bên dưới.",
];

function FacebookStatus({ account }: { account: SocialAccountDto | undefined }) {
  if (!account) return <p className="text-sm text-muted">Chưa kết nối Fanpage. BGH và Biên tập chỉ chọn được Zalo (đăng tay) cho tới khi kết nối.</p>;
  return (
    <div className="space-y-1 text-sm">
      <p className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{account.name}</span>
        {account.status === "ACTIVE" ? <Badge tone="success">Đang hoạt động</Badge> : <Badge tone="danger">Cần kết nối lại</Badge>}
      </p>
      <p className="text-muted">
        Kết nối lúc {formatDateTime(account.connectedAt)}
        {account.checkedAt ? ` · kiểm tra gần nhất ${formatDateTime(account.checkedAt)}` : ""}
      </p>
      {account.lastError && <p className="text-danger">{account.lastError}</p>}
    </div>
  );
}

// Trang Quản trị: kết nối Fanpage (Page ID + mã của người dùng hệ thống), kiểm tra lại, ngắt; giải thích Zalo bán tự động.
export function SocialConnections() {
  const { data, error, reload } = useData(getSocialAccounts, undefined);
  const confirm = useConfirm();
  const prompt = usePrompt();
  const toast = useToast();
  const [pageId, setPageId] = useState("");
  const [token, setToken] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);

  const facebook = data?.accounts.find((a) => a.channel === "FACEBOOK");

  async function onConnect(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setErrors({});
    setFormError(null);
    try {
      await connectFacebook({ pageId: pageId.trim(), token: token.trim(), confirmPassword: password });
      setToken("");
      setPassword("");
      toast.success("Đã kết nối Fanpage.");
      reload();
    } catch (err) {
      const fields = err instanceof ApiError && err.fields ? Object.fromEntries(Object.entries(err.fields).map(([k, v]) => [k, v?.[0] ?? ""])) : {};
      setErrors(fields);
      setFormError(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function onCheck() {
    setBusy(true);
    try {
      const account = await checkFacebook();
      if (account.status === "ACTIVE") toast.success("Mã vẫn dùng được.");
      else toast.error(account.lastError ?? "Mã không còn dùng được, cần kết nối lại.");
      reload();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  async function onDisconnect() {
    const ok = await confirm({
      title: "Ngắt kết nối Fanpage?",
      message: "Mã sẽ bị xoá khỏi hệ thống. Bài Facebook đang hẹn sẽ không đăng được cho tới khi kết nối lại.",
      confirmLabel: "Tiếp tục",
      tone: "danger",
    });
    if (!ok) return;
    const confirmPassword = await prompt({ title: "Nhập lại mật khẩu", label: "Mật khẩu của bạn", kind: "password", required: true, confirmLabel: "Ngắt kết nối", tone: "danger" });
    if (!confirmPassword) return;
    setBusy(true);
    try {
      await disconnectFacebook(confirmPassword);
      toast.success("Đã ngắt kết nối Fanpage.");
      reload();
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <DataState loading={!data && !error} error={error} onRetry={reload}>
      {data && (
        <div className="space-y-8">
          <Section
            title="Facebook"
            description="Đăng tự động lên Fanpage của trường qua Graph API."
            actions={
              data.canManage && facebook ? (
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" onClick={onCheck} disabled={busy}>
                    Kiểm tra lại
                  </Button>
                  <Button variant="danger" size="sm" onClick={onDisconnect} disabled={busy}>
                    Ngắt kết nối
                  </Button>
                </div>
              ) : undefined
            }
          >
            <div className="space-y-5">
              <FacebookStatus account={facebook} />
              {!data.keyConfigured && (
                <Alert tone="warning" title="Chưa có khoá mã hoá">
                  Máy chủ chưa đặt SOCIAL_TOKEN_KEY nên chưa lưu được mã. Nhờ người quản lý máy chủ thêm khoá rồi khởi động lại.
                </Alert>
              )}
              {data.canManage ? (
                <form onSubmit={onConnect} className="max-w-xl space-y-4">
                  <h3 className="text-base font-semibold">{facebook ? "Kết nối lại hoặc đổi Fanpage" : "Kết nối Fanpage"}</h3>
                  <Field label="Page ID" required error={errors.pageId} hint="Chỉ gồm chữ số.">
                    {(p) => <Input {...p} inputMode="numeric" autoComplete="off" value={pageId} onChange={(e) => setPageId(e.target.value)} />}
                  </Field>
                  <Field label="Mã truy cập của người dùng hệ thống" required error={errors.token} hint="Mã được mã hoá khi lưu và không bao giờ hiện lại.">
                    {(p) => <PasswordInput {...p} autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />}
                  </Field>
                  <Field label="Nhập lại mật khẩu của bạn" required error={errors.confirmPassword}>
                    {(p) => <PasswordInput {...p} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
                  </Field>
                  {formError && <Alert tone="danger">{formError}</Alert>}
                  <Button type="submit" disabled={busy || !data.keyConfigured}>
                    {busy ? "Đang kiểm tra…" : "Kiểm tra và kết nối"}
                  </Button>
                </form>
              ) : (
                <p className="text-sm text-muted">Bạn chỉ xem được trạng thái. Kết nối/ngắt kết nối cần quyền cấu hình hệ thống.</p>
              )}
              <details className="rounded-2xl border border-border p-4 text-sm">
                <summary className="cursor-pointer font-medium">Các bước lấy Page ID và mã truy cập</summary>
                <ol className="mt-3 list-decimal space-y-2 pl-5">
                  {STEPS.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ol>
              </details>
            </div>
          </Section>

          <Section title="Zalo" description="Bán tự động: hệ thống chuẩn bị chữ và ảnh, người hẹn tự đăng.">
            <div className="space-y-3 text-sm">
              <p>
                Đúng giờ hẹn, hệ thống gửi cho người hẹn ảnh thẻ và chữ đã soạn (qua Telegram nếu đã liên kết, không thì thông báo trên web). Người đó đăng tay lên trang Zalo
                Official Account của trường rồi bấm “Đã đăng lên Zalo”. Quá 72 giờ chưa đăng thì bài tự bỏ qua.
              </p>
              <p className="text-muted">
                Đăng tự động qua Zalo OA Open API cần gói Tăng trưởng (khoảng 1.400.000đ/6 tháng hoặc 2.500.000đ/năm, đã gồm VAT) và OA đã xác thực. Khi trường mua gói, hệ thống
                sẽ thêm kết nối Zalo ở trang này; cách soạn và hẹn bài không đổi.
              </p>
            </div>
          </Section>
        </div>
      )}
    </DataState>
  );
}
