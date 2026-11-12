-- CreateEnum
CREATE TYPE "EnrollmentStatus" AS ENUM ('STUDYING', 'TRANSFERRED_OUT', 'DROPPED', 'GRADUATED');

-- DropIndex
DROP INDEX "class_enrollments_class_id_idx";

-- AlterTable
ALTER TABLE "class_enrollments" ADD COLUMN     "left_at" DATE,
ADD COLUMN     "note" VARCHAR(500),
ADD COLUMN     "status" "EnrollmentStatus" NOT NULL DEFAULT 'STUDYING';

-- CreateTable
CREATE TABLE "class_transfers" (
    "id" BIGSERIAL NOT NULL,
    "student_id" BIGINT NOT NULL,
    "school_year_id" BIGINT NOT NULL,
    "from_class_id" BIGINT NOT NULL,
    "to_class_id" BIGINT NOT NULL,
    "effective_date" DATE NOT NULL,
    "reason" VARCHAR(500),
    "performed_by" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "class_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "class_transfers_student_id_school_year_id_idx" ON "class_transfers"("student_id", "school_year_id");

-- CreateIndex
CREATE INDEX "class_transfers_from_class_id_idx" ON "class_transfers"("from_class_id");

-- CreateIndex
CREATE INDEX "class_transfers_to_class_id_idx" ON "class_transfers"("to_class_id");

-- CreateIndex
CREATE INDEX "class_enrollments_class_id_status_idx" ON "class_enrollments"("class_id", "status");

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_school_year_id_fkey" FOREIGN KEY ("school_year_id") REFERENCES "school_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_from_class_id_fkey" FOREIGN KEY ("from_class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_to_class_id_fkey" FOREIGN KEY ("to_class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Đang học thì không có ngày nghỉ; đã nghỉ/chuyển trường/ra trường thì bắt buộc có ngày.
ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_left_at_check"
  CHECK (("status" = 'STUDYING') = ("left_at" IS NULL));

ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_classes_check" CHECK ("from_class_id" <> "to_class_id");

-- Ghi bù lịch sử chuyển lớp từ dữ liệu cũ: học sinh có điểm nhập ở một lớp khác lớp đang học trong cùng năm học
-- (trước bước 33 chuyển lớp chỉ đổi class_enrollments). Ngày hiệu lực ước lượng bằng ngày nhập điểm cuối cùng ở lớp cũ.
INSERT INTO "class_transfers" ("student_id", "school_year_id", "from_class_id", "to_class_id", "effective_date", "reason")
SELECT e."student_id", e."school_year_id", s."class_id", e."class_id", MAX(s."created_at")::date, 'Ghi bù từ dữ liệu cũ'
FROM "scores" s
JOIN "assessments" a ON a."id" = s."assessment_id"
JOIN "semesters" se ON se."id" = a."semester_id"
JOIN "class_enrollments" e ON e."student_id" = s."student_id" AND e."school_year_id" = se."school_year_id"
WHERE s."class_id" <> e."class_id"
GROUP BY e."student_id", e."school_year_id", s."class_id", e."class_id";
