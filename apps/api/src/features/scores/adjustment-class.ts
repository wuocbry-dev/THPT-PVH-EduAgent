import type { Prisma } from '../../generated/prisma/client.js';
import { CLASS_NAME_SELECT, type ClassNameParts } from '../academic/class-name.js';
import { placementsAt } from '../academic/enrollment.js';

type AdjustmentDb = Pick<Prisma.TransactionClient, 'score' | 'schoolClass' | 'classEnrollment' | 'classTransfer'>;

interface AdjustmentKey {
  id: bigint;
  assessmentId: bigint;
  studentId: bigint;
  requestedAt: Date;
  assessment: { semester: { schoolYearId: bigint } };
}

// Lớp của một đề nghị điều chỉnh không lưu riêng: là lớp nơi điểm đang được nhập; điểm chưa có (hoặc đã bị xoá) thì là lớp của em
// lúc gửi đề nghị.
export async function adjustmentClasses(db: AdjustmentDb, rows: AdjustmentKey[]): Promise<Map<string, { id: bigint } & ClassNameParts>> {
  if (rows.length === 0) return new Map();
  const scores = await db.score.findMany({
    where: { OR: rows.map((r) => ({ assessmentId: r.assessmentId, studentId: r.studentId })) },
    select: { assessmentId: true, studentId: true, classId: true },
  });
  const entered = new Map(scores.map((s) => [`${s.assessmentId}:${s.studentId}`, s.classId]));
  const classOf = new Map<string, bigint>();
  for (const r of rows) {
    const id =
      entered.get(`${r.assessmentId}:${r.studentId}`) ??
      (await placementsAt(db, r.assessment.semester.schoolYearId, r.requestedAt, { studentIds: [r.studentId] })).get(r.studentId.toString())?.classId;
    if (id) classOf.set(r.id.toString(), id);
  }
  const classes = await db.schoolClass.findMany({ where: { id: { in: [...new Set(classOf.values())] } }, select: { id: true, ...CLASS_NAME_SELECT } });
  const byId = new Map(classes.map((c) => [c.id, c]));
  return new Map([...classOf].flatMap(([key, id]) => (byId.has(id) ? [[key, byId.get(id)!] as const] : [])));
}
