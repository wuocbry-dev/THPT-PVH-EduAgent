"use client";

import { LogOut } from "lucide-react";
import { useState } from "react";
import { clearChatStorage } from "@/shared/lib/chat-storage";
import { Button, Dialog } from "@/shared/ui";
import { logout } from "../api/auth-api";
import { LOGGED_OUT_PATH } from "../config";

// Đăng xuất có xác nhận (bước 29); xong thì tới trang "Bạn đã đăng xuất".
export function LogoutButton() {
  const [asking, setAsking] = useState(false);
  const [pending, setPending] = useState(false);

  async function confirm() {
    setPending(true);
    // Đăng xuất phía server lỗi (mất mạng…) vẫn chuyển trang như trước.
    await logout().catch(() => undefined);
    // Tải lại toàn trang (không dùng router): với cacheComponents, Next giữ các trang đã mở ở dạng ẩn (<Activity>) kèm
    // trạng thái, nên sau đăng xuất dữ liệu và hộp thoại của người vừa thoát vẫn còn trong trình duyệt. Điều hướng cứng
    // xoá sạch mọi trạng thái phía client.
    // Bước 42: lịch sử chatbot chỉ ở trình duyệt – xoá hết trước khi rời (máy tính dùng chung ở trường).
    clearChatStorage();
    window.location.replace(LOGGED_OUT_PATH);
  }

  return (
    <>
      <Button variant="ghost" size="sm" onClick={() => setAsking(true)} className="h-9">
        <LogOut className="size-4" aria-hidden />
        Đăng xuất
      </Button>
      <Dialog
        open={asking}
        size="sm"
        onClose={() => !pending && setAsking(false)}
        title="Đăng xuất khỏi hệ thống?"
        description="Bạn sẽ cần đăng nhập lại để tiếp tục làm việc."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAsking(false)} disabled={pending}>
              Huỷ
            </Button>
            <Button onClick={confirm} loading={pending} data-autofocus>
              {pending ? "Đang đăng xuất…" : "Đăng xuất"}
            </Button>
          </>
        }
      />
    </>
  );
}
