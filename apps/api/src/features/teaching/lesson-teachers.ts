import type { Prisma } from '../../generated/prisma/client.js';

type Db = Pick<Prisma.TransactionClient, 'teachingAssignment'>;

// Giáo viên dạy một môn ở một lớp trong học kỳ KHÔNG lưu ở thời khoá biểu hay dạy thay mà suy từ phân công: phân công theo học
// kỳ được ưu tiên hơn phân công cả năm (cùng quy tắc với hàm teacher_of của CSDL).
export interface LessonTeacher {
  assignmentId: bigint;
  teacherId: bigint;
  teacher: { user: { fullName: string } };
}

export interface LessonKey {
  classId: bigint;
  subjectId: bigint;
  semesterId: bigint;
}

export async function lessonTeachers(db: Db, lessons: readonly LessonKey[]): Promise<(key: LessonKey) => LessonTeacher | undefined> {
  if (lessons.length === 0) return () => undefined;
  const rows = await db.teachingAssignment.findMany({
    where: {
      classId: { in: [...new Set(lessons.map((l) => l.classId))] },
      subjectId: { in: [...new Set(lessons.map((l) => l.subjectId))] },
      OR: [{ semesterId: null }, { semesterId: { in: [...new Set(lessons.map((l) => l.semesterId))] } }],
    },
    select: { id: true, classId: true, subjectId: true, semesterId: true, teacherId: true, teacher: { select: { user: { select: { fullName: true } } } } },
  });
  const by = new Map(rows.map((a) => [`${a.classId}:${a.subjectId}:${a.semesterId ?? ''}`, { assignmentId: a.id, teacherId: a.teacherId, teacher: a.teacher }]));
  return (k) => by.get(`${k.classId}:${k.subjectId}:${k.semesterId}`) ?? by.get(`${k.classId}:${k.subjectId}:`);
}

// Các lớp–môn một giáo viên dạy trong học kỳ (điều kiện lọc tiết theo giáo viên).
export async function lessonsTaughtBy(db: Db, teacherId: bigint, semesterId: bigint): Promise<{ classId: bigint; subjectId: bigint }[]> {
  return db.teachingAssignment.findMany({
    where: { teacherId, OR: [{ semesterId }, { semesterId: null, class: { schoolYear: { semesters: { some: { id: semesterId } } } } }] },
    select: { classId: true, subjectId: true },
  });
}
