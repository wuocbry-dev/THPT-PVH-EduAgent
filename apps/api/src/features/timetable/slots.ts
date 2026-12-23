import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '../../generated/prisma/client.js';
import { lessonsTaughtBy, lessonTeachers, type LessonTeacher } from '../teaching/lesson-teachers.js';

type Db = Pick<Prisma.TransactionClient, 'timetableSlot' | 'teachingAssignment' | 'timetable' | 'fixedPeriod'>;

export const SLOT_INCLUDE = {
  class: { include: { grade: true } },
  subject: true,
  room: true,
  timetable: { select: { semesterId: true } },
} satisfies Prisma.TimetableSlotInclude;
type StoredSlot = Prisma.TimetableSlotGetPayload<{ include: typeof SLOT_INCLUDE }>;

// Một tiết đã xếp kèm giáo viên suy từ phân công.
export type SlotRow = StoredSlot & LessonTeacher & { id: string };

interface SlotKey {
  timetableId: bigint;
  classId: bigint;
  day: number;
  period: number;
}

// Tiết không có cột id: khoá là (phiên bản, lớp, thứ, tiết). API dùng chuỗi ghép làm mã tiết.
export const slotId = (s: SlotKey): string => `${s.timetableId}-${s.classId}-${s.day}-${s.period}`;
export const slotKey = (s: SlotKey) => ({ timetableId_classId_day_period: { timetableId: s.timetableId, classId: s.classId, day: s.day, period: s.period } });

export function parseSlotId(id: string): SlotKey {
  const m = /^(\d{1,18})-(\d{1,18})-([1-7])-(\d{1,2})$/.exec(id);
  if (!m) throw new NotFoundException('Không tìm thấy tiết');
  return { timetableId: BigInt(m[1]!), classId: BigInt(m[2]!), day: Number(m[3]), period: Number(m[4]) };
}

export async function withTeachers(db: Db, rows: StoredSlot[]): Promise<SlotRow[]> {
  const teacherOf = await lessonTeachers(db, rows.map((r) => ({ classId: r.classId, subjectId: r.subjectId, semesterId: r.timetable.semesterId })));
  return rows.flatMap((r) => {
    const t = teacherOf({ classId: r.classId, subjectId: r.subjectId, semesterId: r.timetable.semesterId });
    return t ? [{ ...r, ...t, id: slotId(r) }] : [];
  });
}

export interface SlotFilter {
  classId?: bigint;
  teacherId?: bigint;
  roomId?: bigint;
  day?: number;
  period?: number;
  locked?: boolean;
}

// Các tiết của một phiên bản, xếp theo thứ rồi tiết.
export async function loadSlots(db: Db, timetableId: bigint, filter: SlotFilter = {}): Promise<SlotRow[]> {
  const { teacherId, ...where } = filter;
  let taught: { classId: bigint; subjectId: bigint }[] | null = null;
  if (teacherId !== undefined) {
    const version = await db.timetable.findUnique({ where: { id: timetableId }, select: { semesterId: true } });
    taught = version ? await lessonsTaughtBy(db, teacherId, version.semesterId) : [];
    if (taught.length === 0) return [];
  }
  const rows = await db.timetableSlot.findMany({
    where: { timetableId, ...where, ...(taught ? { OR: taught } : {}) },
    include: SLOT_INCLUDE,
    orderBy: [{ day: 'asc' }, { period: 'asc' }],
  });
  const slots = await withTeachers(db, rows);
  return teacherId === undefined ? slots : slots.filter((s) => s.teacherId === teacherId);
}

// Tiết cố định kèm số khối (null = cả trường).
export async function loadFixed(db: Pick<Db, 'fixedPeriod'>) {
  const rows = await db.fixedPeriod.findMany({ include: { grade: { select: { level: true } } }, orderBy: [{ day: 'asc' }, { period: 'asc' }, { grade: { level: 'asc' } }] });
  return rows.map(({ grade, ...f }) => ({ ...f, gradeLevel: grade?.level ?? null }));
}

// Đổi giáo viên của phân công làm các tiết đã xếp đổi người dạy: cho CSDL kiểm lại trùng giờ (trigger timetable_slots_checks chạy khi
// ghi tiết), trùng thì báo như vi phạm ràng buộc duy nhất và cả giao dịch bị huỷ.
export async function recheckSlots(db: Pick<Db, 'timetableSlot'>, where: Prisma.TimetableSlotWhereInput): Promise<void> {
  for (const locked of [true, false]) await db.timetableSlot.updateMany({ where: { AND: [where, { locked }] }, data: { locked } });
}
