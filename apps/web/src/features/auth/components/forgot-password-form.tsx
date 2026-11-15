"use client";

import { STUDENT_RESET_WAIT_HOURS } from "@pvh/shared";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useLayoutEffect, useState, type FormEvent } from "react";
import { Alert, Button, Input } from "@/shared/ui";
import { forgotPassword } from "../api/auth-api";
import { LOGIN_PATH } from "../config";

export function BackToLogin() {
  return (
    <p className="text-center text-sm">
      <Link href={LOGIN_PATH} className="inline-flex items-center gap-1.5 rounded-xl font-medium text-primary hover:underline focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none">
        <ArrowLeft className="size-4" aria-hidden />
        Quay lại đăng nhập
      </Link>
    </p>
  );
}

// Học sinh có email do trường cấp, hoặc email đã xác minh trong Hồ sơ (sau 72 giờ), gõ email đó vào ô trên.
const STUDENT_HINT = `Học sinh: gõ email do trường cấp hoặc email đã xác minh trong Hồ sơ (dùng được ${STUDENT_RESET_WAIT_HOURS} giờ sau khi xác minh). Chưa có email đã xác minh: liên hệ giáo viên chủ nhiệm để được cấp lại mã kích hoạt, sau đó vào trang Kích hoạt tài khoản để đặt mật khẩu mới.`;

export function ForgotPasswordForm() {
  const [message, setMessage] = useState<string | null>(null);
  const [studentHint, setStudentHint] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  // Next giữ trang đã rời ở dạng ẩn (<Activity>, do cacheComponents) kèm trạng thái: khi trang bị ẩn thì bỏ trạng thái
  // "đang gửi", thông báo cũ và xoá ô nhập (có mật khẩu), để lần quay lại form dùng được ngay và không lộ dữ liệu cũ.
  useLayoutEffect(
    () => () => {
      setPending(false);
      setError(null);
      setMessage(null);
      setStudentHint(false);
    },
    [],
  );

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const identifier = String(new FormData(e.currentTarget).get("identifier")).trim();
    setPending(true);
    setError(null);
    try {
      const res = await forgotPassword(identifier);
      setStudentHint(res.studentHint);
      setMessage(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  if (message) {
    return (
      <div className="space-y-4">
        <Alert tone="success">{message} Không thấy thư thì xem cả mục Thư rác.</Alert>
        {studentHint && (
          <Alert tone="info" title="Nếu bạn là học sinh">
            {STUDENT_HINT}{" "}
            <Link href="/kich-hoat" className="font-medium text-primary underline">
              Kích hoạt tài khoản
            </Link>
          </Alert>
        )}
        <BackToLogin />
      </div>
    );
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <p className="text-sm text-muted">Nhập email đăng nhập, email nhận thông báo đã xác minh hoặc mã giáo viên. Link đặt lại mật khẩu được gửi tới cả hai email (và Telegram nếu bạn đã liên kết).</p>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Email hoặc mã đăng nhập</span>
        <Input name="identifier" autoComplete="username" required maxLength={150} />
      </label>
      <Alert tone="info">{STUDENT_HINT}</Alert>
      {error && <Alert tone="danger">{error}</Alert>}
      <Button type="submit" full loading={pending}>
        Gửi link đặt lại mật khẩu
      </Button>
      <BackToLogin />
    </form>
  );
}
