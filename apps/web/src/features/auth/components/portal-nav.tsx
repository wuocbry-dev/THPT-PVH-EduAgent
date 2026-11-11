import { PORTAL_INFO, type MyAcademicDto, type Portal } from "@pvh/shared";
import { serverApi } from "@/shared/lib/server-api";
import { getCurrentUser } from "../api/get-current-user";
import { PortalNavLinks } from "./portal-nav-links";

// Giáo viên có chủ nhiệm lớp nào không (mục homeroomOnly). Lỗi thì coi như có: đây chỉ là ẩn giao diện, không phải chốt
// quyền (API kiểm tra lại isHomeroomOf ở mọi đường đọc dữ liệu lớp chủ nhiệm).
async function isHomeroomTeacher(): Promise<boolean> {
  try {
    const me = await serverApi<MyAcademicDto>("/academic/me");
    return me.homeroomClasses.length > 0;
  } catch {
    return true;
  }
}

// Menu của cổng: chỉ hiện mục mà người dùng có quyền (và mục "Lớp chủ nhiệm" chỉ với giáo viên chủ nhiệm).
// Đọc phiên đăng nhập nên phải đặt trong <Suspense>.
export async function PortalNav({ portal }: { portal: Portal }) {
  const user = await getCurrentUser();
  const { path, nav, name } = PORTAL_INFO[portal];
  const allowed = nav.filter((item) => !item.permissions || item.permissions.some((p) => user.permissions.includes(p)));
  const homeroom = allowed.some((item) => item.homeroomOnly) ? await isHomeroomTeacher() : true;
  const items = allowed.filter((item) => !item.homeroomOnly || homeroom);

  return (
    <nav aria-label={`Menu ${name}`}>
      <PortalNavLinks path={path} items={items} large={portal === "hoc-sinh"} />
    </nav>
  );
}
