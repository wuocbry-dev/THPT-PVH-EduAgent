"use client";

import { studentLeftAllows } from "@pvh/shared";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";

// Component nhỏ (usePathname đặt trong <Suspense>, xem CLAUDE.md): học sinh đã nghỉ mở trang khác Điểm/Hồ sơ thì về trang chủ.
export function LeftStudentRedirect() {
  const pathname = usePathname();
  const router = useRouter();
  const allowed = studentLeftAllows(pathname);
  useEffect(() => {
    if (!allowed) router.replace("/hoc-sinh");
  }, [allowed, router]);
  return null;
}
