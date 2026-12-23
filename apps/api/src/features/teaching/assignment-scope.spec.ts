import { assignmentCovers, type AssignmentScope } from '../scores/score-rules.js';
import { activeAssignmentWhere, type AssignmentContext } from './assignment-scope.js';

// Bước 52: "phân công còn hiệu lực" (điều kiện Prisma) phải cùng ý nghĩa với assignmentCovers (quyền điểm) ở học kỳ hiện tại.
// Bộ khớp nhỏ chỉ hiểu đúng các toán tử hàm sinh ra (AND, OR, so bằng, `in`, `not`).
type Row = { id: bigint; teacherId: bigint; classId: bigint; subjectId: bigint; schoolYearId: bigint; semesterId: bigint | null };

function matches(row: Row, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, cond]) => {
    if (key === 'AND') return (cond as Record<string, unknown>[]).every((w) => matches(row, w));
    if (key === 'OR') return (cond as Record<string, unknown>[]).some((w) => matches(row, w));
    // Năm học của phân công là năm học của lớp.
    if (key === 'class') return (cond as { schoolYearId: bigint }).schoolYearId === row.schoolYearId;
    const value = row[key as keyof Row];
    if (cond !== null && typeof cond === 'object') {
      const c = cond as { in?: unknown[]; not?: unknown };
      if (c.in) return c.in.includes(value);
      if ('not' in c) return value !== c.not;
      throw new Error(`Toán tử chưa hỗ trợ ở ${key}`);
    }
    return value === cond;
  });
}

describe('activeAssignmentWhere', () => {
  const ctx: AssignmentContext = { schoolYearId: 1n, semesterId: 12n, semesterName: 'Học kỳ II' };
  // Năm 1: HK I = 11, HK II = 12; năm cũ 2 có HK 21.
  const rows: Row[] = [
    { id: 1n, teacherId: 7n, classId: 100n, subjectId: 5n, schoolYearId: 1n, semesterId: null }, // cả năm
    { id: 2n, teacherId: 7n, classId: 101n, subjectId: 5n, schoolYearId: 1n, semesterId: 11n }, // HK I (giáo viên cũ)
    { id: 3n, teacherId: 8n, classId: 101n, subjectId: 5n, schoolYearId: 1n, semesterId: 12n }, // HK II (giáo viên mới)
    { id: 4n, teacherId: 7n, classId: 102n, subjectId: 6n, schoolYearId: 2n, semesterId: null }, // năm khác
    { id: 5n, teacherId: 7n, classId: 103n, subjectId: 6n, schoolYearId: 2n, semesterId: 21n },
  ];

  it('khớp đúng như assignmentCovers ở học kỳ hiện tại, với mọi phân công', () => {
    const scopes: AssignmentScope[] = rows.map((r) => ({
      teacherId: r.teacherId.toString(),
      classId: r.classId.toString(),
      subjectId: r.subjectId.toString(),
      schoolYearId: r.schoolYearId.toString(),
      semesterId: r.semesterId?.toString() ?? null,
    }));
    for (const r of rows) {
      const covers = assignmentCovers(scopes.filter((s) => s.teacherId === r.teacherId.toString() && s.classId === r.classId.toString()), {
        teacherId: r.teacherId.toString(),
        classId: r.classId.toString(),
        subjectId: r.subjectId.toString(),
        schoolYearId: ctx.schoolYearId.toString(),
        semesterId: ctx.semesterId.toString(),
      });
      expect([r.id, matches(r, activeAssignmentWhere(ctx) as Record<string, unknown>)]).toEqual([r.id, covers]);
    }
    expect(rows.filter((r) => matches(r, activeAssignmentWhere(ctx) as Record<string, unknown>)).map((r) => r.id)).toEqual([1n, 3n]);
  });

  it('điều kiện thêm được ghép bằng AND, không đè điều kiện hiệu lực', () => {
    const where = activeAssignmentWhere(ctx, { teacherId: 7n, OR: [{ classId: 101n }, { classId: 102n }] }) as Record<string, unknown>;
    expect(rows.filter((r) => matches(r, where)).map((r) => r.id)).toEqual([]);
    const where2 = activeAssignmentWhere(ctx, { classId: 101n }) as Record<string, unknown>;
    expect(rows.filter((r) => matches(r, where2)).map((r) => r.id)).toEqual([3n]);
  });

  it('không có năm/học kỳ hiện hành → không khớp gì (không bao giờ nới thành mọi phân công)', () => {
    const where = activeAssignmentWhere(null, { teacherId: 7n }) as Record<string, unknown>;
    expect(rows.filter((r) => matches(r, where))).toEqual([]);
  });
});
