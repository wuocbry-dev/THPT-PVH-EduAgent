import { Suspense } from "react";
import { LeftStudentGuard } from "@/features/academic";
import { PortalShell } from "@/features/auth";

// Proxy (src/proxy.ts) đã chặn người chưa đăng nhập hoặc không thuộc cổng này trước khi tới đây.
// LeftStudentGuard: học sinh đã nghỉ học/chuyển trường chỉ còn trang chủ, Điểm, Hồ sơ (bước 33).
export default function Layout({ children }: LayoutProps<"/hoc-sinh">) {
  return (
    <PortalShell portal="hoc-sinh">
      <Suspense fallback={null}>
        <LeftStudentGuard />
      </Suspense>
      {children}
    </PortalShell>
  );
}
