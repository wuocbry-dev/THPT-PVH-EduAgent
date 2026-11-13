-- CreateEnum
CREATE TYPE "ResultLevel" AS ENUM ('TOT', 'KHA', 'DAT', 'CHUA_DAT');

-- CreateTable
CREATE TABLE "conduct_ratings" (
    "id" BIGSERIAL NOT NULL,
    "student_id" BIGINT NOT NULL,
    "semester_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "level" "ResultLevel" NOT NULL,
    "comment" VARCHAR(500),
    "absences_excused" INTEGER NOT NULL DEFAULT 0,
    "absences_unexcused" INTEGER NOT NULL DEFAULT 0,
    "rated_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "conduct_ratings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conduct_history" (
    "id" BIGSERIAL NOT NULL,
    "student_id" BIGINT NOT NULL,
    "semester_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "action" VARCHAR(10) NOT NULL,
    "old_level" "ResultLevel",
    "new_level" "ResultLevel",
    "old_absences_excused" INTEGER,
    "new_absences_excused" INTEGER,
    "old_absences_unexcused" INTEGER,
    "new_absences_unexcused" INTEGER,
    "comment" VARCHAR(500),
    "source" VARCHAR(10) NOT NULL,
    "changed_by" BIGINT NOT NULL,
    "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conduct_history_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "conduct_reopens" (
    "id" BIGSERIAL NOT NULL,
    "class_id" BIGINT NOT NULL,
    "semester_id" BIGINT NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "until" TIMESTAMPTZ NOT NULL,
    "opened_by" BIGINT NOT NULL,
    "opened_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "conduct_reopens_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "conduct_ratings_class_id_semester_id_idx" ON "conduct_ratings"("class_id", "semester_id");

-- CreateIndex
CREATE UNIQUE INDEX "conduct_ratings_student_id_semester_id_key" ON "conduct_ratings"("student_id", "semester_id");

-- CreateIndex
CREATE INDEX "conduct_history_student_id_semester_id_idx" ON "conduct_history"("student_id", "semester_id");

-- CreateIndex
CREATE INDEX "conduct_reopens_class_id_semester_id_idx" ON "conduct_reopens"("class_id", "semester_id");

-- AddForeignKey
ALTER TABLE "conduct_ratings" ADD CONSTRAINT "conduct_ratings_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_ratings" ADD CONSTRAINT "conduct_ratings_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_ratings" ADD CONSTRAINT "conduct_ratings_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_ratings" ADD CONSTRAINT "conduct_ratings_rated_by_fkey" FOREIGN KEY ("rated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_history" ADD CONSTRAINT "conduct_history_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_history" ADD CONSTRAINT "conduct_history_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_reopens" ADD CONSTRAINT "conduct_reopens_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_reopens" ADD CONSTRAINT "conduct_reopens_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_reopens" ADD CONSTRAINT "conduct_reopens_opened_by_fkey" FOREIGN KEY ("opened_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Số buổi nghỉ trong một học kỳ: 0–200. Nhận xét tối đa 500 ký tự (đã giới hạn ở kiểu cột).
ALTER TABLE "conduct_ratings" ADD CONSTRAINT "conduct_ratings_absences" CHECK (
  "absences_excused" BETWEEN 0 AND 200 AND "absences_unexcused" BETWEEN 0 AND 200
);
ALTER TABLE "conduct_history" ADD CONSTRAINT "conduct_history_action" CHECK ("action" IN ('CREATE', 'UPDATE', 'DELETE'));

-- Lịch sử rèn luyện chỉ được thêm, dùng chung cờ dọn dữ liệu kiểm thử với score_history
-- (SET LOCAL pvh.allow_score_history_purge = 'on' trong transaction).
CREATE TRIGGER conduct_history_no_update BEFORE UPDATE OR DELETE ON "conduct_history"
  FOR EACH ROW EXECUTE FUNCTION score_history_immutable();
CREATE TRIGGER conduct_history_no_truncate BEFORE TRUNCATE ON "conduct_history"
  FOR EACH STATEMENT EXECUTE FUNCTION score_history_immutable();
