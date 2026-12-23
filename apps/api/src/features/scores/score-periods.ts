import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

type Db = Pick<PrismaService, 'schoolClass' | 'classPeriodQuota' | 'subjectPeriodQuota' | 'teachingAssignment' | 'assessment'>;

export const pairKey = (a: bigint | string, b: bigint | string) => `${a}:${b}`;

// Số tiết/tuần của lớp–môn: ghi đè theo lớp, không có thì định mức theo khối, không có nữa thì số tiết phân công.
// Dùng chung cho ĐTB (số cột thường xuyên tối thiểu) và lời nhắc thiếu cột thường xuyên (bước 53).
export async function periodsPerWeekMap(prisma: Db, classIds: bigint[]): Promise<Map<string, number>> {
  if (classIds.length === 0) return new Map();
  const classes = await prisma.schoolClass.findMany({ where: { id: { in: classIds } }, select: { id: true, gradeId: true, schoolYearId: true } });
  const [overrides, quotas, assignments] = await Promise.all([
    prisma.classPeriodQuota.findMany({ where: { classId: { in: classIds } } }),
    prisma.subjectPeriodQuota.findMany({
      where: { schoolYearId: { in: [...new Set(classes.map((c) => c.schoolYearId))] }, gradeId: { in: [...new Set(classes.map((c) => c.gradeId))] } },
    }),
    prisma.teachingAssignment.findMany({ where: { classId: { in: classIds } }, select: { classId: true, subjectId: true, periodsPerWeek: true } }),
  ]);
  const result = new Map<string, number>();
  for (const a of assignments) result.set(pairKey(a.classId, a.subjectId), Math.max(result.get(pairKey(a.classId, a.subjectId)) ?? 0, a.periodsPerWeek));
  for (const c of classes) {
    for (const q of quotas) {
      if (q.gradeId === c.gradeId && q.schoolYearId === c.schoolYearId) result.set(pairKey(c.id, q.subjectId), q.periodsPerWeek);
    }
  }
  for (const o of overrides) result.set(pairKey(o.classId, o.subjectId), o.periodsPerWeek);
  return result;
}

// Số cột (đợt) thường xuyên đang dùng của từng lớp–môn trong một học kỳ; đợt đã huỷ không tính. `publishedOnly`: chỉ cột đã
// công bố ở lớp đó (người chỉ được xem điểm đã công bố).
export async function regularCounts(
  prisma: Pick<PrismaService, 'assessmentClass'>,
  semesterId: bigint,
  classIds: bigint[],
  publishedOnly = false,
): Promise<Map<string, number>> {
  if (classIds.length === 0) return new Map();
  const rows = await prisma.assessmentClass.findMany({
    where: {
      classId: { in: classIds },
      publishedAt: publishedOnly ? { not: null } : undefined,
      assessment: { semesterId, type: 'THUONG_XUYEN', cancelledAt: null },
    },
    select: { classId: true, assessment: { select: { subjectId: true } } },
  });
  const out = new Map<string, number>();
  for (const r of rows) out.set(pairKey(r.classId, r.assessment.subjectId), (out.get(pairKey(r.classId, r.assessment.subjectId)) ?? 0) + 1);
  return out;
}
