-- Bước 40: gợi ý xếp thời khoá biểu, giáo viên nghỉ, dạy thay theo ngày.
-- CreateEnum
CREATE TYPE "TimetableSuggestionStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "AbsenceSession" AS ENUM ('FULL_DAY', 'MORNING', 'AFTERNOON');

-- CreateEnum
CREATE TYPE "SubstitutionStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- AlterTable
ALTER TABLE "subjects" ADD COLUMN     "prefers_double" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "room_kind" VARCHAR(50);

-- AlterTable
ALTER TABLE "timetable_slots" ADD COLUMN     "locked" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "timetable_suggestions" (
    "id" BIGSERIAL NOT NULL,
    "semester_id" BIGINT NOT NULL,
    "base_version_id" BIGINT,
    "result_version_id" BIGINT,
    "name" VARCHAR(120) NOT NULL,
    "params" JSONB NOT NULL,
    "status" "TimetableSuggestionStatus" NOT NULL DEFAULT 'QUEUED',
    "progress" INTEGER NOT NULL DEFAULT 0,
    "result" JSONB,
    "error" VARCHAR(500),
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "timetable_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_absences" (
    "id" BIGSERIAL NOT NULL,
    "teacher_id" BIGINT NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "session" "AbsenceSession" NOT NULL DEFAULT 'FULL_DAY',
    "reason" VARCHAR(200),
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_at" TIMESTAMPTZ,

    CONSTRAINT "teacher_absences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_substitutions" (
    "id" BIGSERIAL NOT NULL,
    "date" DATE NOT NULL,
    "period" INTEGER NOT NULL,
    "class_id" BIGINT NOT NULL,
    "assignment_id" BIGINT NOT NULL,
    "original_teacher_id" BIGINT NOT NULL,
    "substitute_teacher_id" BIGINT,
    "absence_id" BIGINT,
    "reason" VARCHAR(200),
    "status" "SubstitutionStatus" NOT NULL DEFAULT 'ACTIVE',
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "cancelled_by" BIGINT,
    "cancelled_at" TIMESTAMPTZ,

    CONSTRAINT "timetable_substitutions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_class_notices" (
    "id" BIGSERIAL NOT NULL,
    "class_id" BIGINT NOT NULL,
    "date" DATE NOT NULL,
    "kind" VARCHAR(10) NOT NULL,
    "sent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "timetable_class_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timetable_suggestions_semester_id_created_at_idx" ON "timetable_suggestions"("semester_id", "created_at");

-- CreateIndex
CREATE INDEX "teacher_absences_teacher_id_from_date_idx" ON "teacher_absences"("teacher_id", "from_date");

-- CreateIndex
CREATE INDEX "timetable_substitutions_date_status_idx" ON "timetable_substitutions"("date", "status");

-- CreateIndex
CREATE INDEX "timetable_substitutions_substitute_teacher_id_date_idx" ON "timetable_substitutions"("substitute_teacher_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_class_notices_class_id_date_kind_key" ON "timetable_class_notices"("class_id", "date", "kind");

-- AddForeignKey
ALTER TABLE "timetable_suggestions" ADD CONSTRAINT "timetable_suggestions_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_suggestions" ADD CONSTRAINT "timetable_suggestions_base_version_id_fkey" FOREIGN KEY ("base_version_id") REFERENCES "timetables"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_suggestions" ADD CONSTRAINT "timetable_suggestions_result_version_id_fkey" FOREIGN KEY ("result_version_id") REFERENCES "timetables"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_suggestions" ADD CONSTRAINT "timetable_suggestions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_absences" ADD CONSTRAINT "teacher_absences_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_absences" ADD CONSTRAINT "teacher_absences_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_assignment_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "teaching_assignments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_original_teacher_id_fkey" FOREIGN KEY ("original_teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_substitute_teacher_id_fkey" FOREIGN KEY ("substitute_teacher_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_absence_id_fkey" FOREIGN KEY ("absence_id") REFERENCES "teacher_absences"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Mỗi học kỳ chỉ một lần gợi ý đang chờ/đang chạy.
CREATE UNIQUE INDEX "timetable_suggestions_one_running" ON "timetable_suggestions"("semester_id") WHERE "status" IN ('QUEUED', 'RUNNING');
ALTER TABLE "timetable_suggestions" ADD CONSTRAINT "timetable_suggestions_progress_check" CHECK ("progress" BETWEEN 0 AND 100);

-- Nghỉ từ ngày ≤ đến ngày.
ALTER TABLE "teacher_absences" ADD CONSTRAINT "teacher_absences_range_check" CHECK ("from_date" <= "to_date");

-- Dạy thay: tiết hợp lệ; người dạy thay khác giáo viên gốc; một lớp–ngày–tiết và một người dạy thay–ngày–tiết chỉ một bản ghi ACTIVE.
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_period_check" CHECK ("period" BETWEEN 1 AND 10);
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_not_self_check" CHECK ("substitute_teacher_id" IS NULL OR "substitute_teacher_id" <> "original_teacher_id");
CREATE UNIQUE INDEX "timetable_substitutions_class_active" ON "timetable_substitutions"("date", "period", "class_id") WHERE "status" = 'ACTIVE';
CREATE UNIQUE INDEX "timetable_substitutions_teacher_active" ON "timetable_substitutions"("date", "period", "substitute_teacher_id") WHERE "status" = 'ACTIVE' AND "substitute_teacher_id" IS NOT NULL;

-- Thông báo lớp: FREE (tiết trống) hoặc FILLED (đã có người dạy bù).
ALTER TABLE "timetable_class_notices" ADD CONSTRAINT "timetable_class_notices_kind_check" CHECK ("kind" IN ('FREE', 'FILLED'));
