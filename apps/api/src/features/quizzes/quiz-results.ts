import { quizScore } from '@pvh/shared';
import type { PrismaService } from '../../infrastructure/database/prisma.service.js';

// Kết quả làm bài không lưu trong CSDL mà tính từ các đáp án đã chọn (giống khung nhìn v_quiz_attempt_results): câu đúng khi
// chọn đủ và chỉ đúng các đáp án đúng, câu bỏ trống là sai.
type Db = Pick<PrismaService, '$queryRaw'>;

export interface AttemptResult {
  correctCount: number;
  totalCount: number;
  score: number;
}

export async function attemptResults(prisma: Db, attemptIds: bigint[]): Promise<Map<bigint, AttemptResult>> {
  if (attemptIds.length === 0) return new Map();
  const rows = await prisma.$queryRaw<{ attempt_id: bigint; total: number; correct: number }[]>`
    SELECT attempt_id, count(*)::int AS total, (count(*) FILTER (WHERE correct))::int AS correct
    FROM (
      SELECT aq.attempt_id, bool_and((ao.selected_at IS NOT NULL) = o.is_correct) AS correct
      FROM quiz_attempt_questions aq
      JOIN quiz_options o ON o.question_id = aq.question_id
      LEFT JOIN quiz_attempt_options ao ON ao.attempt_id = aq.attempt_id AND ao.option_id = o.id
      WHERE aq.attempt_id = ANY(${attemptIds}::bigint[])
      GROUP BY aq.attempt_id, aq.question_id
    ) q GROUP BY attempt_id`;
  const found = new Map(rows.map((r) => [r.attempt_id, r]));
  return new Map(
    attemptIds.map((id) => {
      const { total = 0, correct = 0 } = found.get(id) ?? {};
      return [id, { correctCount: correct, totalCount: total, score: quizScore(correct, total) }];
    }),
  );
}

// Theo từng câu của một bộ, chỉ các lần đã nộp: số lượt có trả lời, số lượt đúng.
export async function questionResults(prisma: Db, quizId: bigint): Promise<Map<bigint, { answered: number; right: number }>> {
  const rows = await prisma.$queryRaw<{ question_id: bigint; answered: number; right: number }[]>`
    SELECT question_id, (count(*) FILTER (WHERE answered))::int AS answered, (count(*) FILTER (WHERE correct))::int AS "right"
    FROM (
      SELECT aq.question_id, bool_or(ao.selected_at IS NOT NULL) AS answered, bool_and((ao.selected_at IS NOT NULL) = o.is_correct) AS correct
      FROM quiz_attempts a
      JOIN quiz_attempt_questions aq ON aq.attempt_id = a.id
      JOIN quiz_options o ON o.question_id = aq.question_id
      LEFT JOIN quiz_attempt_options ao ON ao.attempt_id = a.id AND ao.option_id = o.id
      WHERE a.quiz_id = ${quizId} AND a.submitted_at IS NOT NULL
      GROUP BY a.id, aq.question_id
    ) q GROUP BY question_id`;
  return new Map(rows.map((r) => [r.question_id, { answered: r.answered, right: r.right }]));
}
