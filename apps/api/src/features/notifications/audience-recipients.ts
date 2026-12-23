import type { Audience } from '@pvh/shared';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { activeEnrollmentWhere } from '../academic/enrollment.js';
import { activeAssignmentWhere, assignmentContext } from '../teaching/assignment-scope.js';

type Db = Pick<PrismaService, 'user' | 'classEnrollment' | 'teachingAssignment' | 'schoolClass' | 'schoolYear' | 'semester'>;

const STAFF = { status: 'ACTIVE' as const, roles: { some: { role: { code: { not: 'STUDENT' } } } } };

// Bước 43 – người nhận thật của một thông báo/sự kiện theo đối tượng (để gửi email, tin Telegram, nhắc sự kiện):
//   SCHOOL   – học sinh ĐANG HỌC (năm hiện hành) + mọi nhân sự ACTIVE;
//   TEACHERS – mọi nhân sự ACTIVE (không bao giờ có học sinh);
//   GRADE    – học sinh đang học của khối + giáo viên ĐANG dạy (phân công còn hiệu lực, bước 52)/chủ nhiệm lớp trong khối;
//   CLASS    – học sinh đang học của lớp + giáo viên ĐANG dạy/chủ nhiệm lớp.
// Chỉ tài khoản ACTIVE (học sinh đã nghỉ, tài khoản chờ kích hoạt hay bị khoá không nhận). Bỏ người tạo (`except`).
export async function audienceRecipients(
  prisma: Db,
  target: { audience: Audience; gradeLevel: number | null; classId: bigint | null },
  except?: bigint,
): Promise<bigint[]> {
  const ids = new Set<bigint>();
  const studentsWhere =
    target.audience === 'CLASS'
      ? activeEnrollmentWhere({ classId: target.classId! })
      : target.audience === 'GRADE'
        ? activeEnrollmentWhere({ class: { schoolYear: { isCurrent: true }, grade: { level: target.gradeLevel! } } })
        : target.audience === 'SCHOOL'
          ? activeEnrollmentWhere({ class: { schoolYear: { isCurrent: true } } })
          : null;
  if (studentsWhere) {
    const rows = await prisma.classEnrollment.findMany({ where: { ...studentsWhere, student: { user: { status: 'ACTIVE' } } }, select: { studentId: true } });
    for (const r of rows) ids.add(r.studentId);
  }
  if (target.audience === 'SCHOOL' || target.audience === 'TEACHERS') {
    for (const u of await prisma.user.findMany({ where: STAFF, select: { id: true } })) ids.add(u.id);
  } else {
    const classWhere =
      target.audience === 'CLASS' ? { id: target.classId! } : { schoolYear: { isCurrent: true }, grade: { level: target.gradeLevel! } };
    const [assigned, homeroom] = await Promise.all([
      prisma.teachingAssignment.findMany({
        where: activeAssignmentWhere(await assignmentContext(prisma), { class: classWhere, teacher: { user: { status: 'ACTIVE' } } }),
        select: { teacherId: true },
      }),
      prisma.schoolClass.findMany({ where: { ...classWhere, homeroomTeacher: { user: { status: 'ACTIVE' } } }, select: { homeroomTeacherId: true } }),
    ]);
    for (const a of assigned) ids.add(a.teacherId);
    for (const h of homeroom) if (h.homeroomTeacherId) ids.add(h.homeroomTeacherId);
  }
  if (except !== undefined) ids.delete(except);
  return [...ids];
}
