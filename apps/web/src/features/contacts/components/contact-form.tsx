"use client";

import { useEffect, useState, type FormEvent } from "react";
import { getContactFormToken, sendContact } from "../api/contacts-api";
import { Alert, Button, Input, Textarea } from "@/shared/ui";

// F07 – form liên hệ. Chống bot (bước 37): ô ẩn `website`, token ký kèm thời điểm mở form (gửi quá nhanh coi như bot),
// server giới hạn theo IP và email. Không dùng CAPTCHA bên thứ ba.
export function ContactForm() {
  const [done, setDone] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [formToken, setFormToken] = useState<string | null>(null);
  const [tokenVersion, setTokenVersion] = useState(0);

  // Lấy token mỗi lần form (mở lại) sẵn sàng; lỗi mạng thì gửi không token (máy chủ bỏ qua nhưng không báo lỗi).
  useEffect(() => {
    let current = true;
    getContactFormToken()
      .then((t) => current && setFormToken(t.token))
      .catch(() => undefined);
    return () => {
      current = false;
    };
  }, [tokenVersion]);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const formEl = e.currentTarget;
    const form = new FormData(formEl);
    setPending(true);
    setError(null);
    setDone(null);
    try {
      const res = await sendContact({
        fullName: String(form.get("fullName")),
        email: String(form.get("email")) || null,
        phone: String(form.get("phone")) || null,
        subject: String(form.get("subject")),
        message: String(form.get("message")),
        website: String(form.get("website")),
        formToken: formToken ?? undefined,
      });
      formEl.reset();
      setTokenVersion((v) => v + 1);
      setDone(res.message);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block space-y-1.5 text-sm font-medium">
          <span>Họ và tên *</span>
          <Input name="fullName" required maxLength={120} autoComplete="name" />
        </label>
        <label className="block space-y-1.5 text-sm font-medium">
          <span>Số điện thoại</span>
          <Input name="phone" type="tel" maxLength={20} autoComplete="tel" />
        </label>
      </div>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Email (cần email hoặc số điện thoại để nhà trường phản hồi)</span>
        <Input name="email" type="email" maxLength={150} autoComplete="email" />
      </label>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Tiêu đề *</span>
        <Input name="subject" required maxLength={200} />
      </label>
      <label className="block space-y-1.5 text-sm font-medium">
        <span>Nội dung * (ít nhất 10 ký tự)</span>
        <Textarea name="message" required minLength={10} maxLength={5000} rows={6} />
      </label>
      {/* Ô ẩn chống bot: người thật không thấy và không điền. */}
      <div aria-hidden className="absolute -left-[9999px] h-0 w-0 overflow-hidden">
        <label>
          Website
          <input name="website" tabIndex={-1} autoComplete="off" />
        </label>
      </div>
      {error && <Alert tone="danger">{error}</Alert>}
      {done && <Alert tone="success">{done}</Alert>}
      <Button type="submit" loading={pending} full className="sm:w-auto">
        {pending ? "Đang gửi…" : "Gửi liên hệ"}
      </Button>
    </form>
  );
}
