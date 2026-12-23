import type { Prisma } from '../../generated/prisma/client.js';

// Khối lưu bằng khoá ngoại grade_id; API vẫn nhận/trả số khối (10, 11, 12).
export const GRADE_LEVEL = { select: { level: true } } satisfies Prisma.GradeDefaultArgs;

// Số khối của một dòng có quan hệ grade (null khi không gắn khối).
export const levelOf = (row: { grade: { level: number } | null }): number | null => row.grade?.level ?? null;

// Các khối của một dòng có bảng con danh sách khối (đối tượng GRADE), từ thấp tới cao.
export const gradeLevelsOf = (row: { grades: { grade: { level: number } }[] }): number[] => row.grades.map((g) => g.grade.level).sort((a, b) => a - b);

type GradeDb = Pick<Prisma.TransactionClient, 'grade'>;

export async function gradeIdOf(db: GradeDb, level: number): Promise<bigint>;
export async function gradeIdOf(db: GradeDb, level: number | null | undefined): Promise<bigint | null>;
export async function gradeIdOf(db: GradeDb, level: number | null | undefined): Promise<bigint | null> {
  if (level === null || level === undefined) return null;
  return (await db.grade.findUniqueOrThrow({ where: { level }, select: { id: true } })).id;
}

// Mã của nhiều khối (bỏ trùng); khối không có trong danh mục thì bị bỏ qua.
export async function gradeIdsOf(db: GradeDb, levels: readonly number[]): Promise<bigint[]> {
  if (levels.length === 0) return [];
  return (await db.grade.findMany({ where: { level: { in: [...levels] } }, select: { id: true }, orderBy: { level: 'asc' } })).map((g) => g.id);
}
