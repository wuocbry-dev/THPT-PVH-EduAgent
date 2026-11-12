"use client";

import { useEffect } from "react";
import { api, isSessionExpired } from "@/shared/lib/api-client";

// Kiểm tra lại phiên tối đa mỗi phút một lần.
const CHECK_EVERY_MS = 60_000;

// Canh phiên đăng nhập trong cổng: khi người dùng bấm, gõ phím hoặc quay lại tab (sau ít nhất 1 phút từ lần kiểm trước)
// thì hỏi /auth/me. Access token hết hạn thì api() tự refresh; phiên đã hết hẳn thì api() dừng mọi request và tải lại
// trang đăng nhập ngay, nên người dùng không thao tác tiếp trên trang của phiên cũ.
export function SessionWatch() {
  useEffect(() => {
    let last = Date.now();
    let busy = false;
    const check = () => {
      if (busy || isSessionExpired() || Date.now() - last < CHECK_EVERY_MS) return;
      busy = true;
      last = Date.now();
      api("/auth/me")
        .catch(() => undefined)
        .finally(() => {
          busy = false;
        });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") check();
    };
    window.addEventListener("pointerdown", check, true);
    window.addEventListener("keydown", check, true);
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("pointerdown", check, true);
      window.removeEventListener("keydown", check, true);
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return null;
}
