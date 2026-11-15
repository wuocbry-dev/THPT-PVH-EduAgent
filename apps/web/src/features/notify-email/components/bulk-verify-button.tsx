"use client";

import { useState } from "react";
import { Button, useConfirm, useToast } from "@/shared/ui";
import { sendBulkVerification } from "../api/notify-email-api";

// Bước 43 – quản trị gửi link xác minh email đăng nhập cho mọi tài khoản đang dùng chưa xác minh. Thư đi dần qua hàng đợi
// (theo trần mỗi phút); mỗi người tối đa 5 link/ngày nên bấm lại không làm phiền ai.
export function BulkVerifyButton() {
  const ask = useConfirm();
  const toast = useToast();
  const [pending, setPending] = useState(false);

  async function run() {
    const ok = await ask({
      title: "Gửi link xác minh email hàng loạt?",
      message: "Mọi tài khoản đang dùng có email đăng nhập chưa xác minh sẽ nhận một thư có link xác minh (hạn 24 giờ). Thư gửi dần trong vài phút.",
      confirmLabel: "Gửi link xác minh",
    });
    if (!ok) return;
    setPending(true);
    try {
      const { queued } = await sendBulkVerification();
      toast.success(queued > 0 ? `Đã xếp ${queued} thư xác minh vào hàng đợi` : "Không còn tài khoản nào cần xác minh email");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <Button variant="secondary" onClick={run} loading={pending}>
      Gửi xác minh email
    </Button>
  );
}
