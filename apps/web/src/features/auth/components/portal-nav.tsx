import { PORTAL_INFO, STUDENT_LEFT_SLUGS, type MyAcademicDto, type Portal, type StudyStatusDto } from "@pvh/shared";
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

// Học sinh đã nghỉ học/chuyển trường (bước 33)? Lỗi thì coi như đang học (chỉ là ẩn giao diện).
async function studentLeft(): Promise<boolean> {
  try {
    const me = await serverApi<MyAcademicDto>("/academic/me");
    return !!me.enrollmentStatus && me.enrollmentStatus !== "STUDYING";
  } catch {
    return false;
  }
}

// Bước 41: Trợ lý học tập đang bật (agent.students_enabled)? Lỗi thì coi như tắt (ẩn mục; vào thẳng trang vẫn thấy lý do).
async function studyEnabled(): Promise<boolean> {
  try {
    return (await serverApi<StudyStatusDto>("/study/status")).enabled;
  } catch {
    return false;
  }
}

// Menu của cổng: chỉ hiện mục mà người dùng có quyền (và mục "Lớp chủ nhiệm" chỉ với giáo viên chủ nhiệm).
// Học sinh đã nghỉ chỉ còn trang chủ, Điểm, Hồ sơ.
// Đọc phiên đăng nhập nên phải đặt trong <Suspense>.
export async function PortalNav({ portal }: { portal: Portal }) {
  const user = await getCurrentUser();
  const { path, nav, name } = PORTAL_INFO[portal];
  const allowed = nav.filter((item) => !item.permissions || item.permissions.some((p) => user.permissions.includes(p)));
  const homeroom = allowed.some((item) => item.homeroomOnly) ? await isHomeroomTeacher() : true;
  const left = portal === "hoc-sinh" && (await studentLeft());
  const study = allowed.some((item) => item.studyOnly) ? await studyEnabled() : true;
  const items = allowed
    .filter((item) => !item.homeroomOnly || homeroom)
    .filter((item) => !item.studyOnly || study)
    .filter((item) => !left || (STUDENT_LEFT_SLUGS as readonly string[]).includes(item.slug));

  return (
    <nav aria-label={`Menu ${name}`}>
      <PortalNavLinks path={path} items={items} large={portal === "hoc-sinh"} />
    </nav>
  );
}
