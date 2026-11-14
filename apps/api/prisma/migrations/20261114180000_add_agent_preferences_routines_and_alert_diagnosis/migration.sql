-- CreateEnum
CREATE TYPE "AgentPreferenceKind" AS ENUM ('BRIEF');

-- CreateEnum
CREATE TYPE "AgentRoutineFrequency" AS ENUM ('DAILY', 'WEEKLY');

-- AlterTable
ALTER TABLE "system_alerts" ADD COLUMN     "diagnosed_at" TIMESTAMPTZ,
ADD COLUMN     "diagnosis" VARCHAR(2000);

-- CreateTable
CREATE TABLE "agent_preferences" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "kind" "AgentPreferenceKind" NOT NULL,
    "enabled" BOOLEAN,
    "time" VARCHAR(5) NOT NULL DEFAULT '06:30',
    "channel" VARCHAR(20) NOT NULL DEFAULT 'auto',
    "last_sent_on" DATE,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "agent_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "agent_routines" (
    "id" BIGSERIAL NOT NULL,
    "owner_id" BIGINT NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "prompt" VARCHAR(500) NOT NULL,
    "frequency" "AgentRoutineFrequency" NOT NULL,
    "weekdays" INTEGER[],
    "time" VARCHAR(5) NOT NULL,
    "channel" VARCHAR(20) NOT NULL DEFAULT 'auto',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "last_run_at" TIMESTAMPTZ,
    "last_ok" BOOLEAN,
    "fail_count" INTEGER NOT NULL DEFAULT 0,
    "disabled_reason" VARCHAR(200),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "agent_routines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "agent_preferences_user_id_kind_key" ON "agent_preferences"("user_id", "kind");

-- CreateIndex
CREATE INDEX "agent_routines_owner_id_idx" ON "agent_routines"("owner_id");

-- CreateIndex
CREATE INDEX "agent_routines_enabled_idx" ON "agent_routines"("enabled");

-- AddForeignKey
ALTER TABLE "agent_preferences" ADD CONSTRAINT "agent_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "agent_routines" ADD CONSTRAINT "agent_routines_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Giờ dạng HH:mm, kênh trong danh sách cho phép, lịch tuần có ít nhất một thứ (1 = Thứ Hai … 7 = Chủ nhật).
ALTER TABLE "agent_preferences" ADD CONSTRAINT "agent_preferences_time_check" CHECK ("time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "agent_preferences" ADD CONSTRAINT "agent_preferences_channel_check" CHECK ("channel" IN ('auto', 'telegram', 'web'));
ALTER TABLE "agent_routines" ADD CONSTRAINT "agent_routines_time_check" CHECK ("time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$');
ALTER TABLE "agent_routines" ADD CONSTRAINT "agent_routines_channel_check" CHECK ("channel" IN ('auto', 'telegram', 'web'));
ALTER TABLE "agent_routines" ADD CONSTRAINT "agent_routines_weekdays_check" CHECK (
  "weekdays" IS NOT NULL
  AND "weekdays" <@ ARRAY[1, 2, 3, 4, 5, 6, 7]
  AND ("frequency" = 'DAILY' OR cardinality("weekdays") > 0)
);
ALTER TABLE "agent_routines" ADD CONSTRAINT "agent_routines_fail_count_check" CHECK ("fail_count" >= 0);
