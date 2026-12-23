import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { currentSemester } from '../academic/semester.js';
import { semesterName } from '../../common/utils/semester-name.js';
import { CLASS_NAME_SELECT, CLASS_ORDER, className } from '../academic/class-name.js';

// "Giáo viên đang dạy lớp" (bước 52) ở MỘT chỗ: phân công còn hiệu lực = năm học hiện hành **và** (cả năm **hoặc** đúng học
// kỳ hiện tại). Cùng ý nghĩa với `assignmentCovers` (score-rules.ts) khi học kỳ là học kỳ hiện tại; quyền điểm vẫn xét theo
// học kỳ của dữ liệu đang xem (assignmentCovers), không dùng hàm này.
// Dùng cho: trắc nghiệm (teacherScope), đối tượng/người nhận thông báo, quyền xem thời khoá biểu lớp, chốt khoá/bỏ vai trò.
// Lịch sử/xếp lịch/điểm theo học kỳ cụ thể giữ truy vấn riêng (xem docs/TIEN-DO.md, bước 52).

export interface AssignmentContext {
  schoolYearId: bigint;
  semesterId: bigint;
  semesterName: string;
}

type Db = Pick<PrismaService, 'schoolYear' | 'semester'>;

// Năm + học kỳ hiện tại; không có năm hiện hành hoặc năm chưa có học kỳ → null. Đọc lại mỗi lần (không đệm).
export async function assignmentContext(prisma: Db, today?: string): Promise<AssignmentContext | null> {
  const semester = await currentSemester(prisma, today);
  return semester ? { schoolYearId: semester.schoolYearId, semesterId: semester.id, semesterName: semesterName(semester) } : null;
}

// Điều kiện Prisma cho phân công còn hiệu lực. Không có bối cảnh → điều kiện KHÔNG khớp gì (không bao giờ nới thành mọi phân công).
export function activeAssignmentWhere(
  ctx: AssignmentContext | null,
  where: Prisma.TeachingAssignmentWhereInput = {},
): Prisma.TeachingAssignmentWhereInput {
  if (!ctx) return { id: { in: [] } };
  return {
    AND: [where, { class: { schoolYearId: ctx.schoolYearId }, OR: [{ semesterId: null }, { semesterId: ctx.semesterId }] }],
  };
}

type AssignmentDb = Db & Pick<PrismaService, 'teachingAssignment'>;

// Lớp–môn mà giáo viên từng dạy năm nay nhưng học kỳ hiện tại đã giao cho người khác → câu lỗi nêu học kỳ, lớp, môn, người dạy
// mới (vd. "Từ Học kỳ II, lớp 10A1 môn Toán do Trần Thị B dạy"). Không có thì null. `subjectId` rỗng = mọi môn của lớp.
export async function handoverProblem(
  prisma: AssignmentDb,
  ctx: AssignmentContext | null,
  teacherId: bigint,
  classId: bigint,
  subjectId?: bigint,
): Promise<string | null> {
  if (!ctx) return null;
  const past = await prisma.teachingAssignment.findMany({
    where: { teacherId, classId, class: { schoolYearId: ctx.schoolYearId }, ...(subjectId ? { subjectId } : {}) },
    select: { subjectId: true },
  });
  if (past.length === 0) return null;
  const now = await prisma.teachingAssignment.findMany({
    where: activeAssignmentWhere(ctx, { classId, subjectId: { in: [...new Set(past.map((p) => p.subjectId))] }, teacherId: { not: teacherId } }),
    include: { class: { select: { ...CLASS_NAME_SELECT } }, subject: { select: { name: true } }, teacher: { select: { user: { select: { fullName: true } } } } },
    orderBy: { subject: { name: 'asc' } },
  });
  if (now.length === 0) return null;
  const parts = now.map((a) => `môn ${a.subject.name} do ${a.teacher.user.fullName} dạy`);
  return `Từ ${ctx.semesterName}, lớp ${className(now[0]!.class)} ${parts.join(', ')}`;
}

type LeftDb = AssignmentDb & Pick<PrismaService, 'schoolClass'>;

// Việc dạy còn lại của một người (dùng chung cho chốt bỏ vai trò Giáo viên và khoá tài khoản): lớp đang chủ nhiệm năm hiện
// hành và số phân công CÒN HIỆU LỰC (phân công học kỳ đã qua chỉ là lịch sử, không tính).
export async function teachingLeft(prisma: LeftDb, userId: bigint): Promise<{ homerooms: { id: bigint; name: string }[]; assignments: number }> {
  const ctx = await assignmentContext(prisma);
  const [homerooms, assignments] = await Promise.all([
    prisma.schoolClass.findMany({
      where: { homeroomTeacherId: userId, schoolYear: { isCurrent: true } },
      select: { id: true, ...CLASS_NAME_SELECT },
      orderBy: CLASS_ORDER,
    }),
    prisma.teachingAssignment.count({ where: activeAssignmentWhere(ctx, { teacherId: userId }) }),
  ]);
  return { homerooms: homerooms.map((c) => ({ id: c.id, name: className(c) })), assignments };
}
