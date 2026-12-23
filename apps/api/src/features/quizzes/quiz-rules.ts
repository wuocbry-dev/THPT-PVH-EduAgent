import { randomInt } from 'node:crypto';
import { isAnswerCorrect, QUIZ_SUBMIT_GRACE_SEC, type QuizAudience } from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { activeAssignmentWhere, assignmentContext } from '../teaching/assignment-scope.js';
import { className } from '../academic/class-name.js';

// Hàm thuần của trắc nghiệm ôn tập (bước 22): đối tượng làm bài, phạm vi soạn của giáo viên, xáo trộn, chấm, hạn nộp.

export interface QuizStudent {
  classId: bigint;
  gradeLevel: number;
}

// Quiz học sinh này thấy (cùng mô hình đối tượng với thư viện số: toàn trường, khối mình, lớp mình). Bước 37: chỉ khi đã
// tới giờ mở; bài đã đóng vẫn hiện (xem lại kết quả) nhưng không bắt đầu được (`quizWindow`).
export function openQuizWhere(student: QuizStudent | null, now = new Date()): Prisma.QuizWhereInput {
  const or: Prisma.QuizWhereInput[] = [{ audience: 'ALL' }];
  if (student) {
    or.push(
      { audience: 'GRADE', grades: { some: { grade: { level: student.gradeLevel } } } },
      { audience: 'CLASS', classes: { some: { classId: student.classId } } },
    );
  }
  return { AND: [{ status: 'PUBLISHED' }, { OR: or }, { OR: [{ opensAt: null }, { opensAt: { lte: now } }] }] };
}

export type QuizWindow = 'UPCOMING' | 'OPEN' | 'CLOSED';

// Bước 37: bài đang trong khung giờ làm không (giờ mở/đóng đều tuỳ chọn).
export function quizWindow(quiz: { opensAt: Date | null; closesAt: Date | null }, now = new Date()): QuizWindow {
  if (quiz.opensAt && quiz.opensAt.getTime() > now.getTime()) return 'UPCOMING';
  if (quiz.closesAt && quiz.closesAt.getTime() <= now.getTime()) return 'CLOSED';
  return 'OPEN';
}

// Hạn nộp chốt lúc bắt đầu: sớm hơn giữa (bắt đầu + thời lượng) và giờ đóng. Sửa giờ đóng sau đó không đổi hạn của lần
// đang làm (lần đó giữ hạn cũ, không bị cắt ngang).
export function attemptDeadline(startedAt: Date, durationMinutes: number | null, closesAt: Date | null): Date | null {
  const byDuration = durationMinutes ? startedAt.getTime() + durationMinutes * 60_000 : null;
  const byClose = closesAt?.getTime() ?? null;
  if (byDuration === null && byClose === null) return null;
  return new Date(Math.min(byDuration ?? Infinity, byClose ?? Infinity));
}

export function canTake(
  student: QuizStudent | null,
  quiz: { status: string; audience: string; gradeLevels: number[]; classIds: bigint[] },
): boolean {
  if (quiz.status !== 'PUBLISHED') return false;
  if (quiz.audience === 'ALL') return true;
  if (!student) return false;
  if (quiz.audience === 'GRADE') return quiz.gradeLevels.includes(student.gradeLevel);
  if (quiz.audience === 'CLASS') return quiz.classIds.some((c) => c === student.classId);
  return false;
}

export type TeacherScope = Map<string, { name: string; grades: Set<number>; classes: { id: bigint; name: string; gradeLevel: number }[] }>;

// Môn giáo viên ĐANG dạy (phân công còn hiệu lực, bước 52: năm hiện hành, cả năm hoặc đúng học kỳ hiện tại), kèm khối và lớp
// của từng môn. Đổi giáo viên giữa năm thì từ học kỳ mới giáo viên cũ không giao bài mới cho lớp–môn đó nữa.
export async function teacherScope(prisma: Pick<PrismaService, 'schoolYear' | 'semester' | 'teachingAssignment'>, teacherId: bigint): Promise<TeacherScope> {
  const scope: TeacherScope = new Map();
  const ctx = await assignmentContext(prisma);
  const rows = await prisma.teachingAssignment.findMany({
    where: activeAssignmentWhere(ctx, { teacherId }),
    include: { subject: { select: { name: true } }, class: { include: { grade: true } } },
  });
  for (const r of rows) {
    const key = r.subjectId.toString();
    const entry = scope.get(key) ?? { name: r.subject.name, grades: new Set<number>(), classes: [] };
    entry.grades.add(r.class.grade.level);
    if (!entry.classes.some((c) => c.id === r.classId)) entry.classes.push({ id: r.classId, name: className(r.class), gradeLevel: r.class.grade.level });
    scope.set(key, entry);
  }
  return scope;
}

export interface TargetCheck {
  audience: QuizAudience;
  gradeLevel: number;
  gradeLevels: number[];
  classIds: bigint[];
}

// Giáo viên chỉ giao cho khối/lớp mình dạy môn đó (không giao toàn trường); trả lý do nếu không hợp lệ.
export function teacherTargetProblem(subject: { grades: Set<number>; classes: { id: bigint }[] } | undefined, t: TargetCheck): string | null {
  if (!subject) return 'Bạn chỉ soạn được trắc nghiệm cho môn mình được phân công dạy';
  if (!subject.grades.has(t.gradeLevel)) return 'Bạn không dạy môn này ở khối đã chọn';
  if (t.audience === 'ALL') return 'Giáo viên chỉ giao trắc nghiệm cho khối hoặc lớp mình dạy';
  if (t.audience === 'GRADE' && t.gradeLevels.some((g) => !subject.grades.has(g))) return 'Bạn chỉ giao được cho khối mình dạy môn này';
  if (t.audience === 'CLASS' && t.classIds.some((c) => !subject.classes.some((x) => x.id === c))) return 'Bạn chỉ giao được cho lớp mình dạy môn này';
  return null;
}

// Fisher–Yates với nguồn ngẫu nhiên an toàn (học sinh không đoán được thứ tự).
export function shuffled<T>(items: readonly T[]): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// Hết hạn nhận câu trả lời: sau hạn nộp + thời gian bù độ trễ mạng.
export const acceptsAnswers = (deadline: Date | null, now = new Date()): boolean =>
  !deadline || now.getTime() <= deadline.getTime() + QUIZ_SUBMIT_GRACE_SEC * 1000;

export interface GradedQuestion {
  questionId: bigint;
  selected: bigint[];
  correct: bigint[];
}

// Chấm cả bài: câu đúng khi chọn đủ và chỉ đúng các đáp án đúng; câu bỏ trống là sai.
export function grade(questions: GradedQuestion[]): { perQuestion: Map<string, boolean>; correctCount: number } {
  const perQuestion = new Map<string, boolean>();
  let correctCount = 0;
  for (const q of questions) {
    const ok = isAnswerCorrect(q.selected.map(String), q.correct.map(String));
    perQuestion.set(q.questionId.toString(), ok);
    if (ok) correctCount++;
  }
  return { perQuestion, correctCount };
}

// Phổ điểm theo 5 khoảng [0,2) [2,4) [4,6) [6,8) [8,10].
export function distribution(scores: number[]): number[] {
  const bins = [0, 0, 0, 0, 0];
  for (const s of scores) bins[Math.min(4, Math.floor(s / 2))]++;
  return bins;
}
