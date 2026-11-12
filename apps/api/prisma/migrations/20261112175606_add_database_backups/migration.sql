-- CreateEnum
CREATE TYPE "BackupStatus" AS ENUM ('RUNNING', 'SUCCESS', 'FAILED');

-- CreateTable
CREATE TABLE "backups" (
    "id" BIGSERIAL NOT NULL,
    "status" "BackupStatus" NOT NULL DEFAULT 'RUNNING',
    "trigger" VARCHAR(10) NOT NULL,
    "triggered_by" BIGINT,
    "started_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finished_at" TIMESTAMPTZ,
    "object_key" VARCHAR(80),
    "size_bytes" BIGINT,
    "error" VARCHAR(500),
    "deleted_at" TIMESTAMPTZ,

    CONSTRAINT "backups_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "backups_object_key_key" ON "backups"("object_key");

-- CreateIndex
CREATE INDEX "backups_started_at_idx" ON "backups"("started_at");

-- AddForeignKey
ALTER TABLE "backups" ADD CONSTRAINT "backups_triggered_by_fkey" FOREIGN KEY ("triggered_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
