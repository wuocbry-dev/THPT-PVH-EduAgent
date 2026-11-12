import { ENROLLMENT_STATUS_NAMES } from "@pvh/shared";
import Link from "next/link";
import type { ReactNode } from "react";

import { formatIsoDay } from "@/shared/lib/format";
import { Alert } from "@/shared/ui";
import { getMyAcademic } from "../api/get-my-academic";
import { LeftStudentRedirect } from "./left-student-redirect";

// Học sinh đã nghỉ học/chuyển trường mà tài khoản chưa khoá (bước 33): cổng chỉ còn trang chủ, Điểm, Hồ sơ.
// Đọc phiên đăng nhập nên đặt trong <Suspense>.

// Đặt ở layout cổng học sinh: vào trang khác (gõ thẳng đường dẫn) thì đưa về trang chủ.
export async function LeftStudentGuard() {
  const me = await getMyAcademic().catch(() => null);
  if (!me?.enrollmentStatus || me.enrollmentStatus === "STUDYING") return null;
  return <LeftStudentRedirect />;
}

// Trang chủ cổng học sinh: em đã nghỉ thì thay các mục của lớp bằng thông báo trạng thái.
export async function StudentHomeGate({ children }: { children: ReactNode }) {
  const me = await getMyAcademic().catch(() => null);
  if (!me?.enrollmentStatus || me.enrollmentStatus === "STUDYING") return <>{children}</>;
  return (
    <Alert
      tone="warning"
      title={`Em đã ${ENROLLMENT_STATUS_NAMES[me.enrollmentStatus].toLowerCase()}${me.leftAt ? ` từ ${formatIsoDay(me.leftAt)}` : ""}`}
    >
      <p>
        Tài khoản của em chỉ còn xem được{" "}
        <Link href="/hoc-sinh/diem" className="underline">
          điểm
        </Link>{" "}
        và{" "}
        <Link href="/hoc-sinh/ho-so" className="underline">
          hồ sơ
        </Link>{" "}
        (chỉ đọc). Nếu thông tin này chưa đúng, em liên hệ giáo viên chủ nhiệm hoặc văn phòng nhà trường.
      </p>
    </Alert>
  );
}
