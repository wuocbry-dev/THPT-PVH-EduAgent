-- CreateEnum
CREATE TYPE "YearOutcome" AS ENUM ('LEN_LOP', 'HOAN_THANH', 'KIEM_TRA_LAI', 'REN_LUYEN_HE', 'KIEM_TRA_LAI_REN_LUYEN_HE', 'O_LAI_LOP');

-- CreateEnum
CREATE TYPE "StudentTitle" AS ENUM ('XUAT_SAC', 'GIOI');

-- CreateTable
CREATE TABLE "term_results" (
    "id" BIGSERIAL NOT NULL,
    "school_year_id" BIGINT NOT NULL,
    "semester_id" BIGINT,
    "student_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "learning" "ResultLevel",
    "conduct" "ResultLevel",
    "absences" INTEGER,
    "initial_outcome" "YearOutcome",
    "outcome" "YearOutcome",
    "title" "StudentTitle",
    "summer_result" "ScoreVerdict",
    "data" JSONB NOT NULL,
    "rules" JSONB NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "finalized_by" BIGINT NOT NULL,
    "finalized_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "term_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "term_result_history" (
    "id" BIGSERIAL NOT NULL,
    "term_result_id" BIGINT NOT NULL,
    "version" INTEGER NOT NULL,
    "snapshot" JSONB NOT NULL,
    "source" VARCHAR(10) NOT NULL,
    "reason" VARCHAR(300),
    "changed_by" BIGINT NOT NULL,
    "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "term_result_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "term_results_school_year_id_semester_id_class_id_idx" ON "term_results"("school_year_id", "semester_id", "class_id");

-- CreateIndex
CREATE UNIQUE INDEX "term_result_history_term_result_id_version_key" ON "term_result_history"("term_result_id", "version");

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_school_year_id_fkey" FOREIGN KEY ("school_year_id") REFERENCES "school_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_finalized_by_fkey" FOREIGN KEY ("finalized_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_history" ADD CONSTRAINT "term_result_history_term_result_id_fkey" FOREIGN KEY ("term_result_id") REFERENCES "term_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_history" ADD CONSTRAINT "term_result_history_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Mỗi học sinh một bản chụp cho mỗi học kỳ và một bản cho cả năm.
CREATE UNIQUE INDEX "term_results_semester_unique" ON "term_results" ("student_id", "semester_id") WHERE "semester_id" IS NOT NULL;
CREATE UNIQUE INDEX "term_results_year_unique" ON "term_results" ("student_id", "school_year_id") WHERE "semester_id" IS NULL;
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_absences" CHECK ("absences" IS NULL OR "absences" BETWEEN 0 AND 400);
-- Kết quả cuối năm, danh hiệu, kết quả rèn luyện hè chỉ có ở bản cả năm.
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_year_only" CHECK (
  "semester_id" IS NULL OR ("initial_outcome" IS NULL AND "outcome" IS NULL AND "title" IS NULL AND "summer_result" IS NULL)
);
ALTER TABLE "term_result_history" ADD CONSTRAINT "term_result_history_source" CHECK ("source" IN ('FINALIZE', 'ADJUST', 'CONDUCT', 'SUMMER'));

-- Lịch sử tổng kết chỉ được thêm (cùng cờ dọn dữ liệu kiểm thử với score_history).
CREATE TRIGGER term_result_history_no_update BEFORE UPDATE OR DELETE ON "term_result_history"
  FOR EACH ROW EXECUTE FUNCTION score_history_immutable();
CREATE TRIGGER term_result_history_no_truncate BEFORE TRUNCATE ON "term_result_history"
  FOR EACH STATEMENT EXECUTE FUNCTION score_history_immutable();
