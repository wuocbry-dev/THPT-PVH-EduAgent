-- Chuẩn hoá trắc nghiệm ôn tập: khối là khoá ngoại, câu và đáp án của mỗi lần làm là dòng riêng (thay mảng/JSON thứ tự và mảng
-- đáp án đã chọn), điểm và số câu đúng tính lúc đọc. Giữ nguyên dữ liệu.
ALTER TABLE "quizzes" ADD COLUMN "grade_id" BIGINT;
UPDATE "quizzes" q SET "grade_id" = g."id" FROM "grades" g WHERE g."level" = q."grade_level";
CREATE TABLE "quiz_grades" (
  "quiz_id" BIGINT NOT NULL,
  "grade_id" BIGINT NOT NULL,
  CONSTRAINT "quiz_grades_pkey" PRIMARY KEY ("quiz_id", "grade_id"),
  CONSTRAINT "quiz_grades_quiz_id_fkey" FOREIGN KEY ("quiz_id") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "quiz_grades_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "quiz_grades_grade_id_idx" ON "quiz_grades"("grade_id");
INSERT INTO "quiz_grades" SELECT DISTINCT q."id", g."id" FROM "quizzes" q, unnest(q."grade_levels") l JOIN "grades" g ON g."level" = l;
-- CHECK và chỉ mục nhắc tới cột bị bỏ mất theo cột.
ALTER TABLE "quizzes" DROP COLUMN "grade_level", DROP COLUMN "grade_levels", ALTER COLUMN "grade_id" SET NOT NULL;
ALTER TABLE "quizzes" DROP CONSTRAINT "quizzes_audience_check", DROP CONSTRAINT "quizzes_window_check", DROP CONSTRAINT "quizzes_duration_check", DROP CONSTRAINT "quizzes_max_attempts_check";
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "quizzes_check_1" CHECK ("audience" <> 'TEACHERS_ONLY'),
  ADD CONSTRAINT "quizzes_check_2" CHECK ("closes_at" IS NULL OR "opens_at" IS NULL OR "closes_at" > "opens_at"),
  ADD CONSTRAINT "quizzes_check_3" CHECK ("duration_minutes" IS NULL OR "duration_minutes" > 0),
  ADD CONSTRAINT "quizzes_check_4" CHECK ("max_attempts" IS NULL OR "max_attempts" > 0);
CREATE INDEX "quizzes_subject_id_idx" ON "quizzes"("subject_id");
CREATE INDEX "quizzes_grade_id_idx" ON "quizzes"("grade_id");

-- ───────── Lần làm ─────────
CREATE TABLE "quiz_attempt_questions" (
  "attempt_id" BIGINT NOT NULL,
  "question_id" BIGINT NOT NULL,
  "position" SMALLINT NOT NULL,
  CONSTRAINT "quiz_attempt_questions_pkey" PRIMARY KEY ("attempt_id", "question_id"),
  CONSTRAINT "quiz_attempt_questions_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "quiz_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "quiz_attempt_questions_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "quiz_questions"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "quiz_attempt_questions_attempt_id_position_key" ON "quiz_attempt_questions"("attempt_id", "position");
CREATE INDEX "quiz_attempt_questions_question_id_idx" ON "quiz_attempt_questions"("question_id");
INSERT INTO "quiz_attempt_questions" SELECT a."id", q."id", u.n FROM "quiz_attempts" a, unnest(a."question_order") WITH ORDINALITY AS u(qid, n) JOIN "quiz_questions" q ON q."id" = u.qid;

CREATE TABLE "quiz_attempt_options" (
  "attempt_id" BIGINT NOT NULL,
  "option_id" BIGINT NOT NULL,
  "position" SMALLINT NOT NULL,
  "selected_at" TIMESTAMPTZ,
  CONSTRAINT "quiz_attempt_options_pkey" PRIMARY KEY ("attempt_id", "option_id"),
  CONSTRAINT "quiz_attempt_options_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "quiz_attempts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "quiz_attempt_options_option_id_fkey" FOREIGN KEY ("option_id") REFERENCES "quiz_options"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "quiz_attempt_options_option_id_idx" ON "quiz_attempt_options"("option_id");
INSERT INTO "quiz_attempt_options" ("attempt_id", "option_id", "position", "selected_at")
  SELECT a."id", o."id", x.n, CASE WHEN o."id" = ANY(w."option_ids") THEN w."updated_at" END
  FROM "quiz_attempts" a
  CROSS JOIN LATERAL jsonb_each(a."option_order") AS e(qid, ids)
  CROSS JOIN LATERAL jsonb_array_elements_text(e.ids) WITH ORDINALITY AS x(oid, n)
  JOIN "quiz_options" o ON o."id" = x.oid::bigint AND o."question_id" = e.qid::bigint
  LEFT JOIN "quiz_answers" w ON w."attempt_id" = a."id" AND w."question_id" = o."question_id";
DROP TABLE "quiz_answers";

UPDATE "quiz_attempts" SET "deadline" = "started_at" + interval '1 second' WHERE "deadline" <= "started_at";
UPDATE "quiz_attempts" SET "auto_submitted" = false WHERE "auto_submitted" AND "submitted_at" IS NULL;
ALTER TABLE "quiz_attempts" DROP COLUMN "question_order", DROP COLUMN "option_order", DROP COLUMN "score", DROP COLUMN "correct_count", DROP COLUMN "total_count";
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_check_1" CHECK ("deadline" IS NULL OR "deadline" > "started_at"),
  ADD CONSTRAINT "quiz_attempts_check_2" CHECK (NOT "auto_submitted" OR "submitted_at" IS NOT NULL);
DROP INDEX "quiz_attempts_quiz_id_student_id_idx";
CREATE INDEX "quiz_attempts_quiz_id_idx" ON "quiz_attempts"("quiz_id");
CREATE INDEX "quiz_attempts_student_id_idx" ON "quiz_attempts"("student_id");
ALTER INDEX "quiz_attempts_student_id_started_at_idx" RENAME TO "quiz_attempts_student_started_idx";
