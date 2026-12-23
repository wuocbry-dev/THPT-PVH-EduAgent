import { ConflictException } from '@nestjs/common';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

// Năm học đã kết thúc chỉ đọc (bước 35). MỌI thao tác ghi gắn với một năm học (điểm, đợt thi, hạn nhập, khoá sổ,
// rèn luyện, chốt/công bố tổng kết, định mức, phân công, thời khoá biểu, lớp, học kỳ) gọi assertYearOpen (hoặc biến thể
// theo học kỳ/lớp) trong service, không tự viết điều kiện ở chỗ khác.

// Năm đã kết thúc = không phải năm hiện hành VÀ (đã kết thúc trước khi năm hiện hành bắt đầu, HOẶC là năm đi của một lần
// chuyển năm học đang có hiệu lực). Năm tương lai hay năm phụ chồng lên năm hiện hành vẫn sửa được; chưa có năm hiện hành
// thì không khoá năm nào.
export function isClosedYear(year: { isCurrent: boolean; endDate: Date }, current: { startDate: Date } | null, rolledOver = false): boolean {
  return !year.isCurrent && !!current && (year.endDate < current.startDate || rolledOver);
}

// Ngoại lệ có chủ đích:
// - summer: kết quả sau hè (kiểm tra lại, rèn luyện hè) của năm LIỀN TRƯỚC năm hiện hành (năm đi của lần chuyển đang có hiệu lực);
// - adjustment: gửi/duyệt đề nghị điều chỉnh điểm của một lớp năm cũ khi BGH đang mở lại cho lớp đó (edit_reopens, loại ADJUSTMENT).
export type YearException = { kind: 'summer' } | { kind: 'adjustment'; classId: bigint };

type Db = Pick<PrismaService, 'schoolYear' | 'semester' | 'schoolClass' | 'yearRollover' | 'editReopen'>;

export const closedYearMessage = (name: string) =>
  `Năm học ${name} đã kết thúc, chỉ xem được. Sửa dữ liệu năm cũ chỉ qua đề nghị điều chỉnh điểm khi Ban giám hiệu mở lại cho lớp.`;

// Tên năm học nếu năm đó đã kết thúc (null = còn sửa được).
export async function closedYearName(prisma: Db, schoolYearId: bigint): Promise<string | null> {
  const [year, current, rolled] = await Promise.all([
    prisma.schoolYear.findUnique({ where: { id: schoolYearId }, select: { name: true, isCurrent: true, endDate: true } }),
    prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { startDate: true } }),
    prisma.yearRollover.count({ where: { fromYearId: schoolYearId, undoneAt: null } }),
  ]);
  return year && isClosedYear(year, current, rolled > 0) ? year.name : null;
}

// Hạn mở lại điều chỉnh điểm đang có hiệu lực của một lớp (null = không mở).
export async function adjustmentReopenUntil(prisma: Pick<PrismaService, 'editReopen'>, classId: bigint, now = new Date()): Promise<Date | null> {
  const open = await prisma.editReopen.findFirst({ where: { kind: 'ADJUSTMENT', classId, until: { gt: now } }, orderBy: { until: 'desc' } });
  return open?.until ?? null;
}

export async function assertYearOpen(prisma: Db, schoolYearId: bigint, exception?: YearException): Promise<void> {
  const name = await closedYearName(prisma, schoolYearId);
  if (!name) return;
  if (exception?.kind === 'summer') {
    const current = await prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    const rollover = current
      ? await prisma.yearRollover.findFirst({ where: { fromYearId: schoolYearId, toYearId: current.id, undoneAt: null }, select: { id: true } })
      : null;
    if (rollover) return;
  }
  if (exception?.kind === 'adjustment') {
    const cls = await prisma.schoolClass.findUnique({ where: { id: exception.classId }, select: { schoolYearId: true } });
    if (cls?.schoolYearId === schoolYearId && (await adjustmentReopenUntil(prisma, exception.classId))) return;
  }
  throw new ConflictException(closedYearMessage(name));
}

export async function assertSemesterOpen(prisma: Db, semesterId: bigint, exception?: YearException): Promise<void> {
  const semester = await prisma.semester.findUnique({ where: { id: semesterId }, select: { schoolYearId: true } });
  if (semester) await assertYearOpen(prisma, semester.schoolYearId, exception);
}

export async function assertClassOpen(prisma: Db, classId: bigint, exception?: YearException): Promise<void> {
  const cls = await prisma.schoolClass.findUnique({ where: { id: classId }, select: { schoolYearId: true } });
  if (cls) await assertYearOpen(prisma, cls.schoolYearId, exception);
}
