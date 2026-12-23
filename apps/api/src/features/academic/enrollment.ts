import type { EnrollmentStatus } from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

// Học sinh trong lớp (bước 33). Trạng thái trong lớp (class_enrollments.status) tách khỏi trạng thái tài khoản:
// em nghỉ học vẫn còn bản ghi trong lớp và điểm, chỉ không còn là "học sinh đang học".

// Điều kiện "đang học". MỌI chỗ cần danh sách học sinh hiện tại của lớp (bảng nhập điểm, tiến độ, sĩ số, đối tượng
// thông báo/trắc nghiệm/thư viện, thời khoá biểu của học sinh, danh sách lớp mặc định) dùng hàm này, không tự viết điều kiện.
export function activeEnrollmentWhere(where: Prisma.ClassEnrollmentWhereInput = {}): Prisma.ClassEnrollmentWhereInput {
  return { ...where, status: 'STUDYING' };
}

type Db = Pick<PrismaService, 'classEnrollment' | 'classTransfer'>;

// Bản ghi trong lớp của học sinh ở năm học, chỉ khi em còn đang học.
export function activeEnrollment<T extends Prisma.ClassEnrollmentInclude>(prisma: Pick<PrismaService, 'classEnrollment'>, studentId: bigint, schoolYearId: bigint, include?: T) {
  return prisma.classEnrollment.findFirst({ where: activeEnrollmentWhere({ studentId, class: { schoolYearId } }), include });
}

export interface StudentPlacement {
  studentId: bigint;
  classId: bigint; // lớp của em tại thời điểm hỏi
  currentClassId: bigint; // lớp hiện tại (class_enrollments)
  status: EnrollmentStatus;
  leftAt: Date | null;
}

// Lớp của học sinh tại một ngày trong năm học: lớp hiện tại, trừ khi em chuyển lớp SAU ngày đó thì là lớp em rời đi
// ở lần chuyển sớm nhất sau ngày đó. Dùng cho "lớp lúc cuối kỳ" (thống kê, bảng tổng hợp, số tiết/tuần khi tính ĐTB).
export async function placementsAt(
  prisma: Db,
  schoolYearId: bigint,
  at: Date,
  filter: { studentIds?: bigint[] } = {},
): Promise<Map<string, StudentPlacement>> {
  const [enrollments, later] = await Promise.all([
    prisma.classEnrollment.findMany({
      where: { class: { schoolYearId }, studentId: filter.studentIds ? { in: filter.studentIds } : undefined },
      select: { studentId: true, classId: true, status: true, leftAt: true },
    }),
    prisma.classTransfer.findMany({
      where: { fromClass: { schoolYearId }, effectiveDate: { gt: at }, studentId: filter.studentIds ? { in: filter.studentIds } : undefined },
      orderBy: [{ effectiveDate: 'asc' }, { id: 'asc' }],
      select: { studentId: true, fromClassId: true },
    }),
  ]);
  const before = new Map<string, bigint>();
  for (const t of later) if (!before.has(t.studentId.toString())) before.set(t.studentId.toString(), t.fromClassId);
  return new Map(
    enrollments.map((e) => [
      e.studentId.toString(),
      { studentId: e.studentId, classId: before.get(e.studentId.toString()) ?? e.classId, currentClassId: e.classId, status: e.status, leftAt: e.leftAt },
    ]),
  );
}

// Em còn học tới ngày `at` không (nghỉ/chuyển trường sau ngày đó vẫn tính là còn học).
export function studyingAt(p: Pick<StudentPlacement, 'status' | 'leftAt'>, at: Date): boolean {
  return p.status === 'STUDYING' || (p.leftAt !== null && p.leftAt > at);
}

// Em đã học trọn năm học có ngày cuối `yearEnd` ở lớp đó không (bước 35, dùng khi XEM năm học đã kết thúc):
// đang học, đã ra trường, hoặc rời lớp (nghỉ, chuyển trường) SAU ngày cuối năm. Sổ điểm, tổng kết, bảng đợt thi–lớp
// của năm cũ dùng hàm này để không gắn nhãn "đã ra trường/đã nghỉ" cho em học hết năm rồi mới rời trường.
// Không thay activeEnrollmentWhere: hàm đó vẫn là "đang học hiện tại" (đối tượng thông báo, trắc nghiệm, thư viện, TKB).
export function enrolledThroughYear(p: Pick<StudentPlacement, 'status' | 'leftAt'>, yearEnd: Date): boolean {
  return p.status === 'STUDYING' || p.status === 'GRADUATED' || (p.leftAt !== null && p.leftAt > yearEnd);
}

// Điều kiện Prisma tương ứng với enrolledThroughYear.
export function enrolledThroughYearWhere(yearEnd: Date, where: Prisma.ClassEnrollmentWhereInput = {}): Prisma.ClassEnrollmentWhereInput {
  return { ...where, OR: [{ status: { in: ['STUDYING', 'GRADUATED'] } }, { leftAt: { gt: yearEnd } }] };
}
