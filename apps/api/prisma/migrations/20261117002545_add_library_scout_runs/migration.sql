-- CreateEnum
CREATE TYPE "LibraryScoutTrigger" AS ENUM ('AUTO', 'MANUAL');

-- CreateEnum
CREATE TYPE "LibraryScoutRunStatus" AS ENUM ('QUEUED', 'RUNNING', 'DONE', 'FAILED', 'SKIPPED');

-- AlterTable
ALTER TABLE "library_candidates" ADD COLUMN     "run_id" BIGINT;

-- AlterTable
ALTER TABLE "library_sources" ADD COLUMN     "fail_streak" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "last_error" VARCHAR(200),
ADD COLUMN     "last_fail_at" TIMESTAMPTZ,
ADD COLUMN     "last_ok_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "library_scout_runs" (
    "id" BIGSERIAL NOT NULL,
    "trigger" "LibraryScoutTrigger" NOT NULL,
    "requested_by" BIGINT,
    "requested" INTEGER NOT NULL,
    "count" INTEGER NOT NULL,
    "subject_id" BIGINT,
    "grade_level" INTEGER,
    "type" "LibraryCandidateType",
    "note" VARCHAR(150),
    "status" "LibraryScoutRunStatus" NOT NULL DEFAULT 'QUEUED',
    "proposed" INTEGER NOT NULL DEFAULT 0,
    "discarded" INTEGER NOT NULL DEFAULT 0,
    "rejected_by_rules" INTEGER NOT NULL DEFAULT 0,
    "sources_used" INTEGER NOT NULL DEFAULT 0,
    "sources_failed" INTEGER NOT NULL DEFAULT 0,
    "reason" VARCHAR(300),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMPTZ,
    "finished_at" TIMESTAMPTZ,

    CONSTRAINT "library_scout_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "library_scout_runs_created_at_idx" ON "library_scout_runs"("created_at");

-- CreateIndex
CREATE INDEX "library_candidates_run_id_idx" ON "library_candidates"("run_id");

-- AddForeignKey
ALTER TABLE "library_scout_runs" ADD CONSTRAINT "library_scout_runs_requested_by_fkey" FOREIGN KEY ("requested_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_scout_runs" ADD CONSTRAINT "library_scout_runs_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_candidates" ADD CONSTRAINT "library_candidates_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "library_scout_runs"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Bước 45: CHỈ MỘT lượt tìm đang chờ/đang chạy cùng lúc (cả tự động và bấm tay). Index duy nhất một phần trên biểu thức
-- hằng: mọi dòng QUEUED/RUNNING có cùng khoá `true` → dòng thứ hai vi phạm (máy chủ bắt lỗi thành 409).
CREATE UNIQUE INDEX "library_scout_runs_one_active" ON "library_scout_runs" ((true)) WHERE "status" IN ('QUEUED', 'RUNNING');

-- Lượt tự động không có người bấm; số lượng, khối hợp lệ.
ALTER TABLE "library_scout_runs" ADD CONSTRAINT "library_scout_runs_auto_no_requester" CHECK ("trigger" = 'MANUAL' OR "requested_by" IS NULL);
ALTER TABLE "library_scout_runs" ADD CONSTRAINT "library_scout_runs_counts" CHECK ("count" >= 0 AND "requested" >= "count" AND "requested" <= 50);
ALTER TABLE "library_scout_runs" ADD CONSTRAINT "library_scout_runs_grade" CHECK ("grade_level" IS NULL OR "grade_level" BETWEEN 10 AND 12);
ALTER TABLE "library_sources" ADD CONSTRAINT "library_sources_fail_streak" CHECK ("fail_streak" >= 0);
