"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useLayoutEffect, useState } from "react";
import { Alert, Button, buttonStyles } from "@/shared/ui";
import { confirmEmailToken, unsubscribeEmail } from "../api/notify-email-api";

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

// Bước 43 – trang mở từ link trong email. Mở trang (GET) KHÔNG làm gì: phải bấm nút (trình quét link của hộp thư mở trước
// thì không tự xác minh/huỷ nhận). Token chỉ đọc từ URL rồi gửi trong body POST; không hiện, không lưu, không ghi log.
function useLinkAction(action: (token: string) => Promise<unknown>) {
  const token = useSearchParams().get("token");
  const [state, setState] = useState<"idle" | "pending" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  useLayoutEffect(
    () => () => {
      setState("idle");
      setError(null);
    },
    [],
  );
  async function run() {
    setState("pending");
    setError(null);
    try {
      await action(token ?? "");
      setState("done");
    } catch (err) {
      setError(errorText(err));
      setState("idle");
    }
  }
  return { token, state, error, run };
}

export function VerifyEmailAction() {
  const { token, state, error, run } = useLinkAction(confirmEmailToken);
  if (!token) return <Alert tone="danger" title="Link không hợp lệ">Hãy mở đúng link trong thư xác minh, hoặc gửi lại link ở trang Tài khoản/Hồ sơ.</Alert>;
  if (state === "done") {
    return (
      <div className="space-y-4">
        <Alert tone="success" title="Đã xác minh email">
          Từ giờ thông báo của trường sẽ được gửi tới địa chỉ này. Bạn đổi loại tin muốn nhận trong mục &ldquo;Nhận thông báo qua email&rdquo;.
        </Alert>
        <Link href="/dang-nhap" className={buttonStyles({ variant: "secondary" })}>
          Đăng nhập cổng
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Bấm nút dưới đây để xác nhận đây là email của bạn. Link chỉ dùng được một lần và hết hạn sau 24 giờ.</p>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button onClick={run} loading={state === "pending"}>
        Xác minh email
      </Button>
    </div>
  );
}

export function UnsubscribeAction() {
  const [name, setName] = useState<string | null>(null);
  const { token, state, error, run } = useLinkAction(async (t) => setName((await unsubscribeEmail(t)).name));
  if (!token) return <Alert tone="danger" title="Link không hợp lệ">Hãy mở đúng link ở cuối email, hoặc tắt loại tin trong trang Tài khoản/Hồ sơ.</Alert>;
  if (state === "done") {
    return (
      <div className="space-y-4">
        <Alert tone="success" title="Đã ngừng nhận">
          Bạn sẽ không nhận email &ldquo;{name}&rdquo; nữa (vẫn xem trên cổng). Bật lại trong mục &ldquo;Nhận thông báo qua email&rdquo; của trang
          Tài khoản/Hồ sơ.
        </Alert>
        <Link href="/dang-nhap" className={buttonStyles({ variant: "secondary" })}>
          Đăng nhập cổng
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">Bấm nút dưới đây để ngừng nhận loại email này. Các loại tin khác vẫn gửi như cũ.</p>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button onClick={run} loading={state === "pending"} variant="danger">
        Ngừng nhận loại tin này
      </Button>
    </div>
  );
}
