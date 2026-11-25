import type { Prisma } from '../../generated/prisma/client.js';

// Giáo viên (bước 48) = có hồ sơ giáo viên **và** đang có vai trò TEACHER **và** tài khoản chưa khoá. Mọi chỗ CHỌN hoặc KIỂM
// giáo viên (chọn chủ nhiệm, phân công, giao việc cho cả tổ, dạy thay, đếm giáo viên) dùng hàm này, không tự đọc thẳng
// teacher_profiles: người đã bị gỡ vai trò Giáo viên vẫn còn hồ sơ (lịch sử) nhưng không còn là giáo viên.
// Truyền `status` để siết thêm (vd. `{ status: 'ACTIVE' }` khi chỉ lấy người đã kích hoạt) hoặc `status: undefined` để tự báo lỗi "đã khoá".
export function activeTeacherWhere(where: Prisma.UserWhereInput = {}): Prisma.UserWhereInput {
  return {
    status: { not: 'LOCKED' },
    teacherProfile: { isNot: null },
    roles: { some: { role: { code: 'TEACHER' } } },
    ...where,
  };
}

// Cùng điều kiện, viết cho truy vấn bắt đầu từ teacher_profiles.
export function activeTeacherProfileWhere(
  where: Prisma.TeacherProfileWhereInput = {},
  user: Prisma.UserWhereInput = {},
): Prisma.TeacherProfileWhereInput {
  return { ...where, user: activeTeacherWhere(user) };
}
