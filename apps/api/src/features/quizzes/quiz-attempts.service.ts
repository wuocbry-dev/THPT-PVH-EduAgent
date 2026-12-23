import { ConflictException, ForbiddenException, HttpException, HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import {
  libraryAudienceLabel,
  QUIZ_STARTS_PER_10_MIN,
  QUIZ_SUBMIT_GRACE_SEC,
  QUIZ_WRITES_PER_MINUTE,
  quizScore,
  type QuizAttemptDto,
  type QuizAvailableDto,
} from '@pvh/shared';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import type { AnswerInput, AvailableQuery, SubmitInput } from './dto/quizzes.dto.js';
import { acceptsAnswers, attemptDeadline, canTake, grade, openQuizWhere, quizWindow, shuffled, type QuizStudent } from './quiz-rules.js';
import { activeEnrollmentWhere } from '../academic/enrollment.js';
import { CLASS_NAME_SELECT, className } from '../academic/class-name.js';
import { GRADE_LEVEL, gradeLevelsOf } from '../academic/grade.js';
import { attemptResults } from './quiz-results.js';

const SUMMARY_INCLUDE = {
  subject: { select: { name: true } },
  grade: GRADE_LEVEL,
  grades: { select: { grade: GRADE_LEVEL } },
  libraryItem: { select: { title: true } },
  creator: { select: { fullName: true } },
  classes: { select: { classId: true, class: { select: { ...CLASS_NAME_SELECT } } } },
  _count: { select: { questions: true } },
} satisfies Prisma.QuizInclude;

// Lần làm kèm câu và đáp án theo đúng thứ tự đã xáo trộn lúc bắt đầu.
const ATTEMPT_INCLUDE = {
  quiz: true,
  questions: { orderBy: { position: 'asc' }, include: { question: true } },
  options: { orderBy: { position: 'asc' }, include: { option: true } },
} satisfies Prisma.QuizAttemptInclude;
type AttemptRow = Prisma.QuizAttemptGetPayload<{ include: typeof ATTEMPT_INCLUDE }>;

// Trắc nghiệm ôn tập – phía học sinh (bước 22). Chấm ở server; đề gửi xuống không bao giờ có đáp án đúng. Hạn nộp tính ở
// server lúc bắt đầu; quá hạn (cộng thời gian bù mạng) thì bài tự nộp với các câu đã lưu, không nhận câu trả lời mới.
// Chỉ ghi các bảng quiz_attempt*: KHÔNG đụng bảng scores (điểm học tập chính thức).
@Injectable()
export class QuizAttemptsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly limits: RateLimitService,
  ) {}

  async available(user: AuthUser, query: AvailableQuery): Promise<QuizAvailableDto[]> {
    const student = await this.student(user);
    const uid = BigInt(user.id);
    await this.finalizeExpired({ studentId: uid });
    const now = new Date();
    const rows = await this.prisma.quiz.findMany({
      where: { AND: [openQuizWhere(student, now), query.libraryItemId ? { libraryItemId: BigInt(query.libraryItemId) } : {}] },
      include: { ...SUMMARY_INCLUDE, attempts: { where: { studentId: uid }, orderBy: { startedAt: 'desc' } } },
      orderBy: [{ publishedAt: 'desc' }, { id: 'desc' }],
      take: 200,
    });
    const results = await attemptResults(this.prisma, rows.flatMap((q) => q.attempts.filter((a) => a.submittedAt).map((a) => a.id)));
    return rows.map((q) => {
      const open = q.attempts.find((a) => !a.submittedAt);
      return {
        id: q.id.toString(),
        title: q.title,
        description: q.description,
        subjectId: q.subjectId.toString(),
        subjectName: q.subject.name,
        gradeLevel: q.grade.level,
        audience: q.audience as QuizAvailableDto['audience'],
        audienceLabel: libraryAudienceLabel(q.audience, gradeLevelsOf(q), q.classes.map((c) => className(c.class))),
        durationMinutes: q.durationMinutes,
        maxAttempts: q.maxAttempts,
        questionCount: q._count.questions,
        status: q.status,
        libraryItemId: q.libraryItemId?.toString() ?? null,
        libraryItemTitle: q.libraryItem?.title ?? null,
        createdByName: q.creator.fullName,
        updatedAt: q.updatedAt.toISOString(),
        opensAt: q.opensAt?.toISOString() ?? null,
        closesAt: q.closesAt?.toISOString() ?? null,
        closed: quizWindow(q, now) === 'CLOSED',
        attempts: q.attempts.map((a) => ({
          id: a.id.toString(),
          startedAt: a.startedAt.toISOString(),
          submittedAt: a.submittedAt?.toISOString() ?? null,
          score: results.get(a.id)?.score ?? null,
        })),
        inProgressId: open?.id.toString() ?? null,
        attemptsLeft: q.maxAttempts === null ? null : Math.max(0, q.maxAttempts - q.attempts.length),
      };
    });
  }

  // Bắt đầu (hoặc mở lại lần đang làm dở). Ngoài đối tượng → 403; hết số lần → 409.
  async start(user: AuthUser, quizId: string): Promise<QuizAttemptDto> {
    const student = await this.student(user);
    const uid = BigInt(user.id);
    const quiz = await this.prisma.quiz.findUnique({
      where: { id: parseId(quizId) },
      include: { grades: { select: { grade: GRADE_LEVEL } }, classes: { select: { classId: true } }, questions: { include: { options: { orderBy: { position: 'asc' } } }, orderBy: { position: 'asc' } } },
    });
    if (!quiz || quiz.status !== 'PUBLISHED') throw new NotFoundException('Không tìm thấy bài ôn tập');
    if (!canTake(student, { ...quiz, gradeLevels: gradeLevelsOf(quiz), classIds: quiz.classes.map((c) => c.classId) })) throw new ForbiddenException('Bài ôn tập này không dành cho lớp của em');
    // Bước 37: trước giờ mở bài không hiện (như không có); sau giờ đóng không bắt đầu lần mới.
    const now = new Date();
    const window = quizWindow(quiz, now);
    if (window === 'UPCOMING') throw new NotFoundException('Không tìm thấy bài ôn tập');

    await this.finalizeExpired({ quizId: quiz.id, studentId: uid });
    const open = await this.prisma.quizAttempt.findFirst({ where: { quizId: quiz.id, studentId: uid, submittedAt: null } });
    if (open) return this.view(user, open.id.toString());
    if (window === 'CLOSED') throw new ConflictException('Bài ôn tập đã đóng, em không bắt đầu lần làm mới được');

    const { count, retryAfterSec } = await this.limits.increment('quiz-start', user.id, 600);
    if (count > QUIZ_STARTS_PER_10_MIN) {
      throw new HttpException(`Em bắt đầu làm bài quá nhiều lần, thử lại sau ${Math.ceil(retryAfterSec / 60)} phút`, HttpStatus.TOO_MANY_REQUESTS);
    }
    if (quiz.maxAttempts !== null) {
      const used = await this.prisma.quizAttempt.count({ where: { quizId: quiz.id, studentId: uid } });
      if (used >= quiz.maxAttempts) throw new ConflictException(`Em đã làm hết ${quiz.maxAttempts} lần cho phép của bài này`);
    }
    if (quiz.questions.length === 0) throw new ConflictException('Bài ôn tập chưa có câu hỏi');

    const questions = quiz.shuffleQuestions ? shuffled(quiz.questions) : quiz.questions;
    const options = questions.flatMap((q) => (quiz.shuffleOptions ? shuffled(q.options) : q.options).map((o, i) => ({ optionId: o.id, position: i + 1 })));
    try {
      const attempt = await this.prisma.quizAttempt.create({
        data: {
          quizId: quiz.id,
          studentId: uid,
          startedAt: now,
          // Hạn chốt lúc bắt đầu (thời lượng và giờ đóng); sửa giờ đóng về sau không cắt ngang lần này.
          deadline: attemptDeadline(now, quiz.durationMinutes, quiz.closesAt),
          questions: { createMany: { data: questions.map((q, i) => ({ questionId: q.id, position: i + 1 })) } },
          options: { createMany: { data: options } },
        },
      });
      return this.view(user, attempt.id.toString());
    } catch (err) {
      // Bấm "Bắt đầu" hai lần cùng lúc: index duy nhất một phần chỉ cho một lần làm dở; trả lại lần đó.
      if (!isUniqueViolation(err)) throw err;
      const existing = await this.prisma.quizAttempt.findFirstOrThrow({ where: { quizId: quiz.id, studentId: uid, submittedAt: null } });
      return this.view(user, existing.id.toString());
    }
  }

  // Xem lần làm: đang làm thì trả đề (không có đáp án đúng) và câu đã chọn; đã nộp (hoặc vừa hết giờ) thì trả kết quả.
  async view(user: AuthUser, attemptId: string): Promise<QuizAttemptDto> {
    let attempt = await this.own(user, attemptId);
    if (!attempt.submittedAt && !acceptsAnswers(attempt.deadline)) attempt = await this.finalize(attempt.id, true);
    return this.toDto(attempt);
  }

  async saveAnswer(user: AuthUser, attemptId: string, input: AnswerInput): Promise<void> {
    await this.limitWrites(user);
    const attempt = await this.openOrFinalize(user, attemptId);
    await this.store(attempt, [input]);
  }

  // Nộp bài. Quá hạn thì không nhận câu trả lời gửi kèm: bài tự nộp với các câu đã lưu, trả 409 kèm thông báo.
  async submit(user: AuthUser, attemptId: string, input: SubmitInput): Promise<QuizAttemptDto> {
    await this.limitWrites(user);
    const current = await this.own(user, attemptId);
    if (current.submittedAt) return this.toDto(current);
    const attempt = await this.openOrFinalize(user, attemptId);
    await this.store(attempt, input.answers);
    return this.toDto(await this.finalize(attempt.id, false));
  }

  // Tự nộp các lần làm đã quá hạn (gọi khi xem danh sách, thống kê, bắt đầu lần mới).
  async finalizeExpired(where: Prisma.QuizAttemptWhereInput): Promise<void> {
    const expired = await this.prisma.quizAttempt.findMany({
      where: { ...where, submittedAt: null, deadline: { lt: new Date(Date.now() - QUIZ_SUBMIT_GRACE_SEC * 1000) } },
      select: { id: true },
      take: 500,
    });
    for (const a of expired) await this.finalize(a.id, true);
  }

  // ── Nội bộ ──

  // Chỉ học sinh làm bài ôn tập (giáo viên xem trước trong trang soạn). Học sinh chưa xếp lớp chỉ làm được bài toàn trường.
  private async student(user: AuthUser): Promise<QuizStudent | null> {
    if (!user.roles.includes('STUDENT')) throw new ForbiddenException('Chỉ học sinh làm bài ôn tập');
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    if (!year) return null;
    const enrollment = await this.prisma.classEnrollment.findFirst({
      where: activeEnrollmentWhere({ studentId: BigInt(user.id), class: { schoolYearId: year.id } }),
      include: { class: { include: { grade: true } } },
    });
    return enrollment ? { classId: enrollment.classId, gradeLevel: enrollment.class.grade.level } : null;
  }

  private async own(user: AuthUser, attemptId: string): Promise<AttemptRow> {
    const attempt = await this.prisma.quizAttempt.findUnique({ where: { id: parseId(attemptId) }, include: ATTEMPT_INCLUDE });
    if (!attempt || attempt.studentId.toString() !== user.id) throw new NotFoundException('Không tìm thấy lần làm bài');
    return attempt;
  }

  private async openOrFinalize(user: AuthUser, attemptId: string): Promise<AttemptRow> {
    const attempt = await this.own(user, attemptId);
    if (attempt.submittedAt) throw new ConflictException('Bài đã nộp, không sửa được nữa');
    if (!acceptsAnswers(attempt.deadline)) {
      await this.finalize(attempt.id, true);
      throw new ConflictException('Đã hết giờ: bài đã được tự nộp với các câu em đã trả lời');
    }
    return attempt;
  }

  private async limitWrites(user: AuthUser) {
    const { count, retryAfterSec } = await this.limits.increment('quiz-write', user.id, 60);
    if (count > QUIZ_WRITES_PER_MINUTE) {
      throw new HttpException(`Thao tác quá nhanh, thử lại sau ${retryAfterSec} giây`, HttpStatus.TOO_MANY_REQUESTS);
    }
  }

  // Lưu câu trả lời: câu phải thuộc lần làm này, đáp án phải thuộc câu đó.
  private async store(attempt: AttemptRow, answers: AnswerInput[]): Promise<void> {
    if (answers.length === 0) return;
    for (const a of answers) {
      const allowed = attempt.options.filter((o) => o.option.questionId.toString() === a.questionId).map((o) => o.optionId.toString());
      if (!attempt.questions.some((q) => q.questionId.toString() === a.questionId)) throw new NotFoundException('Câu hỏi không thuộc bài này');
      if (a.optionIds.some((o) => !allowed.includes(o))) throw new ConflictException('Đáp án không thuộc câu hỏi này');
    }
    await this.prisma.$transaction(async (tx) => {
      // Kết quả tính từ các đáp án đã chọn nên khoá lần làm trước khi ghi: bài vừa nộp xong thì không đổi được nữa.
      const open = await tx.$queryRaw<{ id: bigint }[]>`SELECT id FROM quiz_attempts WHERE id = ${attempt.id} AND submitted_at IS NULL FOR UPDATE`;
      if (open.length === 0) throw new ConflictException('Bài đã nộp, không sửa được nữa');
      const now = new Date();
      for (const a of answers) {
        const of = { attemptId: attempt.id, option: { questionId: BigInt(a.questionId) } };
        const chosen = a.optionIds.map((o) => BigInt(o));
        await tx.quizAttemptOption.updateMany({ where: { ...of, optionId: { notIn: chosen }, selectedAt: { not: null } }, data: { selectedAt: null } });
        await tx.quizAttemptOption.updateMany({ where: { ...of, optionId: { in: chosen }, selectedAt: null }, data: { selectedAt: now } });
      }
    });
  }

  // Khoá lần làm (cập nhật có điều kiện: hai yêu cầu nộp cùng lúc chỉ nộp một lần). Đúng/sai và điểm tính lúc đọc từ các
  // đáp án đã chọn; câu hỏi của bài đã có lượt làm bị khoá nên kết quả không đổi về sau.
  private async finalize(attemptId: bigint, auto: boolean): Promise<AttemptRow> {
    await this.prisma.quizAttempt.updateMany({ where: { id: attemptId, submittedAt: null }, data: { submittedAt: new Date(), autoSubmitted: auto } });
    return this.prisma.quizAttempt.findUniqueOrThrow({ where: { id: attemptId }, include: ATTEMPT_INCLUDE });
  }

  private toDto(attempt: AttemptRow): QuizAttemptDto {
    const ordered = attempt.questions.map((q) => ({ ...q.question, options: attempt.options.filter((o) => o.option.questionId === q.questionId) }));
    const selectedOf = (q: (typeof ordered)[number]) => q.options.filter((o) => o.selectedAt).map((o) => o.optionId.toString());
    const base = {
      id: attempt.id.toString(),
      quizId: attempt.quizId.toString(),
      quizTitle: attempt.quiz.title,
      startedAt: attempt.startedAt.toISOString(),
      deadline: attempt.deadline?.toISOString() ?? null,
      serverNow: new Date().toISOString(),
      submittedAt: attempt.submittedAt?.toISOString() ?? null,
      autoSubmitted: attempt.autoSubmitted,
    };
    if (!attempt.submittedAt) {
      return {
        ...base,
        // Đề đang làm: chỉ nội dung câu và đáp án, KHÔNG có cờ đúng/sai hay giải thích.
        questions: ordered.map((q) => ({
          id: q.id.toString(),
          content: q.content,
          multiple: q.options.filter((o) => o.option.isCorrect).length > 1,
          options: q.options.map((o) => ({ id: o.optionId.toString(), content: o.option.content })),
          selected: selectedOf(q),
        })),
      };
    }
    const show = attempt.quiz.showAnswers;
    const graded = grade(
      ordered.map((q) => ({
        questionId: q.id,
        selected: q.options.filter((o) => o.selectedAt).map((o) => o.optionId),
        correct: q.options.filter((o) => o.option.isCorrect).map((o) => o.optionId),
      })),
    );
    return {
      ...base,
      score: quizScore(graded.correctCount, ordered.length),
      correctCount: graded.correctCount,
      totalCount: ordered.length,
      showAnswers: show,
      results: ordered.map((q) => ({
        id: q.id.toString(),
        content: q.content,
        multiple: q.options.filter((o) => o.option.isCorrect).length > 1,
        options: q.options.map((o) => ({ id: o.optionId.toString(), content: o.option.content, ...(show ? { correct: o.option.isCorrect } : {}) })),
        selected: selectedOf(q),
        isCorrect: graded.perQuestion.get(q.id.toString()) ?? false,
        ...(show ? { explanation: q.explanation } : {}),
      })),
    };
  }
}
