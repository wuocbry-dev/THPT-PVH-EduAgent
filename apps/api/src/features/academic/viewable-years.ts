import { ForbiddenException } from '@nestjs/common';
import type { ViewableYearDto } from '@pvh/shared';
import { can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { isClosedYear } from './school-year-guard.js';

// Bộ chọn năm học ở các trang xem điểm, tổng kết, lớp chủ nhiệm (bước 35): ai xem được năm nào.
// - BGH / người xem mọi điểm (score:read:all, assessment:manage): mọi năm;
// - giáo viên: năm có phân công giảng dạy hoặc có lớp chủ nhiệm;
// - học sinh: năm có bản ghi trong lớp (năm trước của chính em).
type Db = Pick<PrismaService, 'schoolYear' | 'yearRollover'>;

export async function viewableYears(prisma: Db, actor: AuthUser): Promise<ViewableYearDto[]> {
  const uid = BigInt(actor.id);
  const all = can(actor, 'score:read:all') || can(actor, 'assessment:manage');
  const rows = await prisma.schoolYear.findMany({
    where: all
      ? {}
      : {
          OR: [
            { classes: { some: { teachingAssignments: { some: { teacherId: uid } } } } },
            { classes: { some: { homeroomTeacherId: uid } } },
            { classes: { some: { enrollments: { some: { studentId: uid } } } } },
            { isCurrent: true },
          ],
        },
    orderBy: { startDate: 'desc' },
  });
  const current = rows.find((y) => y.isCurrent) ?? null;
  const rolled = new Set(
    (await prisma.yearRollover.findMany({ where: { undoneAt: null }, select: { fromYearId: true } })).map((r) => r.fromYearId.toString()),
  );
  return rows.map((y) => ({ id: y.id.toString(), name: y.name, isCurrent: y.isCurrent, closed: isClosedYear(y, current, rolled.has(y.id.toString())) }));
}

// Năm đang xem: năm được chọn (phải nằm trong danh sách được xem) hoặc năm hiện hành. Học sinh chưa có lớp năm hiện hành
// (đã ra trường, chờ xếp lớp) thì mặc định là năm gần nhất của em.
export async function resolveViewYear(prisma: Db, actor: AuthUser, schoolYearId?: string): Promise<{ years: ViewableYearDto[]; year: ViewableYearDto | null }> {
  const years = await viewableYears(prisma, actor);
  if (schoolYearId) {
    const id = parseId(schoolYearId).toString();
    const year = years.find((y) => y.id === id);
    if (!year) throw new ForbiddenException('Bạn không xem được năm học này');
    return { years, year };
  }
  if (actor.roles.includes('STUDENT')) {
    const uid = BigInt(actor.id);
    const enrolled = await prisma.schoolYear.findFirst({ where: { classes: { some: { enrollments: { some: { studentId: uid } } } } }, orderBy: { startDate: 'desc' } });
    const current = years.find((y) => y.isCurrent);
    const hasCurrent = current && enrolled && enrolled.id.toString() === current.id;
    if (!hasCurrent && enrolled) return { years, year: years.find((y) => y.id === enrolled.id.toString()) ?? null };
  }
  return { years, year: years.find((y) => y.isCurrent) ?? null };
}
