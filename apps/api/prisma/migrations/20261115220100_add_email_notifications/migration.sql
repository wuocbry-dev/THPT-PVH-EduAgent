-- Bước 43 (2/2): loại tin của thông báo, thông báo/sự kiện quan trọng, nhắc sự kiện, hàng đợi email, cài đặt nhận tin.

-- AlterTable
ALTER TABLE "announcements" ADD COLUMN     "important" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "events" ADD COLUMN     "important" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "remind_offsets" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
ADD COLUMN     "reschedule_notice_at" TIMESTAMPTZ,
ADD COLUMN     "rescheduled_from" TIMESTAMPTZ;

-- Mốc nhắc: tối đa 2, chỉ trong danh sách lựa chọn (phút trước giờ bắt đầu).
ALTER TABLE "events" ADD CONSTRAINT "events_remind_offsets_check" CHECK (
  cardinality("remind_offsets") <= 2 AND "remind_offsets" <@ ARRAY[60, 180, 1440, 2880, 10080]::INTEGER[]
);

-- AlterTable
ALTER TABLE "notifications" ADD COLUMN     "category" VARCHAR(40),
ADD COLUMN     "ref_id" BIGINT,
ADD COLUMN     "ref_type" VARCHAR(30);

-- CreateTable
CREATE TABLE "email_deliveries" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "ref_type" VARCHAR(30) NOT NULL,
    "ref_id" BIGINT NOT NULL,
    "mark" VARCHAR(40) NOT NULL DEFAULT '',
    "title" VARCHAR(200) NOT NULL,
    "excerpt" VARCHAR(400) NOT NULL DEFAULT '',
    "link_path" VARCHAR(300),
    "important" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(10) NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "send_after" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMPTZ,
    "deferred" BOOLEAN NOT NULL DEFAULT false,
    "locked_at" TIMESTAMPTZ,
    "sent_at" TIMESTAMPTZ,
    "error" VARCHAR(300),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "email_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_deliveries_status_check" CHECK ("status" IN ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED')),
    CONSTRAINT "email_deliveries_attempts_check" CHECK ("attempts" >= 0),
    CONSTRAINT "email_deliveries_excerpt_check" CHECK (char_length("excerpt") <= 200),
    CONSTRAINT "email_deliveries_link_check" CHECK ("link_path" IS NULL OR "link_path" LIKE '/%')
);

-- CreateTable
CREATE TABLE "event_reminders" (
    "id" BIGSERIAL NOT NULL,
    "event_id" BIGINT NOT NULL,
    "user_id" BIGINT NOT NULL,
    "offset_min" INTEGER NOT NULL,
    "start_at" TIMESTAMPTZ NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "event_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "user_id" BIGINT NOT NULL,
    "category" VARCHAR(40) NOT NULL,
    "email_enabled" BOOLEAN NOT NULL DEFAULT true,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id","category")
);

-- CreateIndex
CREATE INDEX "email_deliveries_status_send_after_idx" ON "email_deliveries"("status", "send_after");

-- CreateIndex
CREATE INDEX "email_deliveries_created_at_idx" ON "email_deliveries"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "email_deliveries_user_id_category_ref_type_ref_id_mark_key" ON "email_deliveries"("user_id", "category", "ref_type", "ref_id", "mark");

-- CreateIndex
CREATE INDEX "event_reminders_created_at_idx" ON "event_reminders"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "event_reminders_event_id_user_id_offset_min_start_at_key" ON "event_reminders"("event_id", "user_id", "offset_min", "start_at");

-- CreateIndex
CREATE INDEX "notifications_ref_type_ref_id_idx" ON "notifications"("ref_type", "ref_id");

-- AddForeignKey
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_reminders" ADD CONSTRAINT "event_reminders_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "event_reminders" ADD CONSTRAINT "event_reminders_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
