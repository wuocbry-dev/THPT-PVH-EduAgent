import { pickSemester, vnDateOf } from '@pvh/shared';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { semesterName } from '../../common/utils/semester-name.js';

// Học kỳ (bước 52) ở MỘT chỗ:
//   currentSemester    – "học kỳ bây giờ" của năm hiện hành (pickSemester: chứa hôm nay → sắp tới → cuối); dùng cho mọi nghĩa
//                        "đang dạy", "tổng tiết hiện tại", "bản thời khoá biểu mặc định".
//   semesterContaining – học kỳ chứa ĐÚNG ngày D (dạy thay, bản thời khoá biểu có hiệu lực của ngày D); không có thì null.
// Không lưu đệm qua request: đổi ngày học kỳ có tác dụng ngay.

type Db = Pick<PrismaService, 'schoolYear' | 'semester'>;

export interface CurrentSemester {
  id: bigint;
  schoolYearId: bigint;
  number: number;
  name: string;
  startDate: string; // YYYY-MM-DD
  endDate: string;
}

const day = (d: Date) => d.toISOString().slice(0, 10);
const dateOf = (text: string) => new Date(`${text}T00:00:00Z`);

// `today` là YYYY-MM-DD theo giờ Việt Nam (mặc định hôm nay).
export async function currentSemester(prisma: Db, today: string = vnDateOf()): Promise<CurrentSemester | null> {
  const year = await prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
  if (!year) return null;
  const rows = await prisma.semester.findMany({ where: { schoolYearId: year.id }, orderBy: { number: 'asc' } });
  const picked = pickSemester(
    rows.map((s) => ({ id: s.id, schoolYearId: s.schoolYearId, number: s.number, name: semesterName(s), startDate: day(s.startDate), endDate: day(s.endDate) })),
    today,
  );
  return picked;
}

// Học kỳ chứa đúng ngày `date` (YYYY-MM-DD); hai năm chồng nhau thì lấy năm tạo sau.
export async function semesterContaining(prisma: Pick<PrismaService, 'semester'>, date: string) {
  const d = dateOf(date);
  return prisma.semester.findFirst({ where: { startDate: { lte: d }, endDate: { gte: d } }, orderBy: { schoolYearId: 'desc' } });
}
