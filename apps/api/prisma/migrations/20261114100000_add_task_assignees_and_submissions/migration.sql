-- CreateEnum
CREATE TYPE "TaskAssigneeStatus" AS ENUM ('TODO', 'IN_PROGRESS', 'DONE');

-- CreateEnum
CREATE TYPE "PrivateFileStatus" AS ENUM ('PENDING', 'READY');

-- DropIndex
DROP INDEX "task_reminders_task_id_remind_type_key";

-- AlterTable: mốc nhắc cũ thuộc về người phụ trách duy nhất của việc.
ALTER TABLE "task_reminders" ADD COLUMN     "user_id" BIGINT;
UPDATE "task_reminders" r SET "user_id" = t."assignee_id" FROM "tasks" t WHERE t."id" = r."task_id";
ALTER TABLE "task_reminders" ALTER COLUMN "user_id" SET NOT NULL;

-- CreateTable
CREATE TABLE "task_assignees" (
    "id" BIGSERIAL NOT NULL,
    "task_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "status" "TaskAssigneeStatus" NOT NULL DEFAULT 'TODO',
    "completed_at" TIMESTAMPTZ,
    "note" VARCHAR(500),
    "removed_at" TIMESTAMPTZ,
    "removed_by" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_assignees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_submissions" (
    "id" BIGSERIAL NOT NULL,
    "task_id" BIGINT NOT NULL,
    "assignee_id" BIGINT NOT NULL,
    "content" VARCHAR(2000),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_submissions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "task_submission_files" (
    "submission_id" BIGINT NOT NULL,
    "file_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "task_submission_files_pkey" PRIMARY KEY ("submission_id","file_id")
);

-- CreateTable
CREATE TABLE "task_comments" (
    "id" BIGSERIAL NOT NULL,
    "task_id" BIGINT NOT NULL,
    "assignee_id" BIGINT,
    "author_id" BIGINT NOT NULL,
    "body" VARCHAR(2000) NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "private_files" (
    "id" BIGSERIAL NOT NULL,
    "key" VARCHAR(80) NOT NULL,
    "purpose" VARCHAR(30) NOT NULL,
    "owner_id" BIGINT NOT NULL,
    "filename" VARCHAR(200) NOT NULL,
    "mime_type" VARCHAR(120) NOT NULL,
    "size" INTEGER NOT NULL,
    "status" "PrivateFileStatus" NOT NULL DEFAULT 'PENDING',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "private_files_pkey" PRIMARY KEY ("id")
);

-- Chuyển dữ liệu cũ: mỗi tasks.assignee_id thành một người nhận (OVERDUE là trạng thái hệ thống, người nhận về TODO).
INSERT INTO "task_assignees" ("task_id", "user_id", "status", "completed_at")
SELECT "id", "assignee_id",
       CASE "status" WHEN 'DONE' THEN 'DONE'::"TaskAssigneeStatus" WHEN 'IN_PROGRESS' THEN 'IN_PROGRESS'::"TaskAssigneeStatus" ELSE 'TODO'::"TaskAssigneeStatus" END,
       "completed_at"
FROM "tasks";

-- CreateIndex
CREATE INDEX "task_assignees_user_id_status_idx" ON "task_assignees"("user_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "task_assignees_task_id_user_id_key" ON "task_assignees"("task_id", "user_id");

-- CreateIndex
CREATE INDEX "task_submissions_task_id_idx" ON "task_submissions"("task_id");

-- CreateIndex
CREATE INDEX "task_submissions_assignee_id_created_at_idx" ON "task_submissions"("assignee_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "task_submission_files_file_id_key" ON "task_submission_files"("file_id");

-- CreateIndex
CREATE INDEX "task_comments_task_id_assignee_id_created_at_idx" ON "task_comments"("task_id", "assignee_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "private_files_key_key" ON "private_files"("key");

-- CreateIndex
CREATE INDEX "private_files_owner_id_status_idx" ON "private_files"("owner_id", "status");

-- CreateIndex
CREATE INDEX "private_files_status_created_at_idx" ON "private_files"("status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "task_reminders_task_id_user_id_remind_type_key" ON "task_reminders"("task_id", "user_id", "remind_type");

-- AddForeignKey
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_removed_by_fkey" FOREIGN KEY ("removed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_submissions" ADD CONSTRAINT "task_submissions_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_submissions" ADD CONSTRAINT "task_submissions_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "task_assignees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_submission_files" ADD CONSTRAINT "task_submission_files_submission_id_fkey" FOREIGN KEY ("submission_id") REFERENCES "task_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_submission_files" ADD CONSTRAINT "task_submission_files_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "private_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "task_assignees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_author_id_fkey" FOREIGN KEY ("author_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "private_files" ADD CONSTRAINT "private_files_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

