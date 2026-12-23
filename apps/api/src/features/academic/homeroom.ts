import type { HomeroomProblem } from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { activeTeacherProfileWhere } from './teacher.js';

// Giáo viên chủ nhiệm không phải vai trò riêng: suy ra từ classes.homeroom_teacher_id.
// Dùng chung cho cấp lại mã kích hoạt (bước 14), xem điểm lớp chủ nhiệm (bước 19), cổng học sinh (bước 20).
export async function isHomeroomOf(
  prisma: Pick<PrismaService, 'schoolClass'>,
  user: Pick<AuthUser, 'id'>,
  classId: bigint,
): Promise<boolean> {
  const count = await prisma.schoolClass.count({
    where: { id: classId, homeroomTeacherId: BigInt(user.id) },
  });
  return count > 0;
}

// ───────────── Lớp có chủ nhiệm hoạt động (bước 52) ─────────────
// Chủ nhiệm hoạt động = người được gán thoả `activeTeacherWhere` (hồ sơ + vai trò Giáo viên + chưa khoá). Lớp không có thì không ai
// nhập được rèn luyện → không chốt được tổng kết. Mọi chỗ cần khái niệm này dùng các hàm dưới, không tự viết điều kiện.

// Phần thông tin chủ nhiệm cần để xét (include vào truy vấn lớp: `homeroomTeacher: { select: HOMEROOM_TEACHER_SELECT }`).
export const HOMEROOM_TEACHER_SELECT = {
  user: { select: { fullName: true, status: true, roles: { select: { role: { select: { code: true } } } } } },
} satisfies Prisma.TeacherProfileSelect;

export interface HomeroomFacts {
  homeroomTeacherId: bigint | string | null;
  // Chủ nhiệm luôn có hồ sơ giáo viên (khoá ngoại tới teacher_profiles).
  homeroomTeacher?: { user: { fullName?: string; status: string; roles: { role: { code: string } }[] } } | null;
}

// Hàm thuần (unit test): NONE (chưa gán), INACTIVE (bị khoá hoặc mất vai trò Giáo viên), null (bình thường).
export function homeroomProblem(cls: HomeroomFacts): HomeroomProblem | null {
  if (cls.homeroomTeacherId === null || !cls.homeroomTeacher) return 'NONE';
  const t = cls.homeroomTeacher.user;
  const isTeacher = t.roles.some((r) => r.role.code === 'TEACHER');
  return t.status !== 'LOCKED' && isTeacher ? null : 'INACTIVE';
}

// Câu hiển thị cạnh ô chọn chủ nhiệm, trong cảnh báo tổng kết và chuyển năm học.
export function homeroomProblemText(cls: HomeroomFacts): string | null {
  const problem = homeroomProblem(cls);
  if (problem === null) return null;
  if (problem === 'NONE') return 'Chưa có chủ nhiệm';
  const name = cls.homeroomTeacher?.user.fullName ? ` (${cls.homeroomTeacher.user.fullName})` : '';
  return cls.homeroomTeacher?.user.status === 'LOCKED' ? `Chủ nhiệm đã bị khoá${name}` : `Chủ nhiệm không còn là giáo viên${name}`;
}

// Điều kiện Prisma: lớp có chủ nhiệm hoạt động.
export function activeHomeroomWhere(): Prisma.SchoolClassWhereInput {
  return { homeroomTeacher: { is: activeTeacherProfileWhere() } };
}

// Điều kiện Prisma: lớp KHÔNG có chủ nhiệm hoạt động (chưa gán hoặc chủ nhiệm không còn hoạt động).
export function missingHomeroomWhere(where: Prisma.SchoolClassWhereInput = {}): Prisma.SchoolClassWhereInput {
  return { AND: [where, { OR: [{ homeroomTeacherId: null }, { homeroomTeacher: { is: { NOT: activeTeacherProfileWhere() } } }] }] };
}
