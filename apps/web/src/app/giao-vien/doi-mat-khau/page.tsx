import type { Metadata } from "next";
import { ChangePasswordPage } from "@/features/auth";

export const metadata: Metadata = { title: "Đổi mật khẩu" };

export default function Page() {
  return <ChangePasswordPage portal="giao-vien" />;
}
