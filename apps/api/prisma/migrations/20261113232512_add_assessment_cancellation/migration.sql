-- CreateEnum
CREATE TYPE "AssessmentStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- AlterTable
ALTER TABLE "assessments" ADD COLUMN     "cancel_reason" VARCHAR(300),
ADD COLUMN     "cancelled_at" TIMESTAMPTZ,
ADD COLUMN     "cancelled_by" BIGINT,
ADD COLUMN     "status" "AssessmentStatus" NOT NULL DEFAULT 'ACTIVE';

-- AddForeignKey
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_cancelled_by_fkey" FOREIGN KEY ("cancelled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Đợt đã huỷ phải có lúc huỷ; đợt đang dùng thì không có thông tin huỷ.
ALTER TABLE "assessments" ADD CONSTRAINT "assessments_cancel_fields" CHECK (
  ("status" = 'ACTIVE' AND "cancelled_at" IS NULL AND "cancel_reason" IS NULL)
  OR ("status" = 'CANCELLED' AND "cancelled_at" IS NOT NULL)
);

-- Bản chụp tổng kết tính lại khi huỷ/khôi phục đợt (nguồn CANCEL).
ALTER TABLE "term_result_history" DROP CONSTRAINT "term_result_history_source";
ALTER TABLE "term_result_history" ADD CONSTRAINT "term_result_history_source" CHECK ("source" IN ('FINALIZE', 'ADJUST', 'CONDUCT', 'SUMMER', 'CANCEL'));
