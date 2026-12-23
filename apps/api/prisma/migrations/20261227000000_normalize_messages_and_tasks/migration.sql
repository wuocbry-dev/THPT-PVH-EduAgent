-- Chuẩn hoá nhóm thông báo, sự kiện, công việc, trợ lý AI: giá trị suy ra được thì không lưu, danh sách thành bảng con,
-- chữ tự do có tập giá trị đóng thành kiểu liệt kê. Dữ liệu đang có được giữ nguyên.

-- ───────── Kiểu liệt kê ─────────
CREATE TYPE "audit_channel" AS ENUM ('WEB', 'TELEGRAM', 'SCHEDULER');
CREATE TYPE "notify_channel" AS ENUM ('WEB', 'TELEGRAM');
CREATE TYPE "pref_channel" AS ENUM ('AUTO', 'TELEGRAM', 'WEB', 'EMAIL');
CREATE TYPE "backup_trigger" AS ENUM ('SCHEDULE', 'MANUAL');
CREATE TYPE "reply_channel" AS ENUM ('EMAIL', 'PHONE');
CREATE TYPE "delivery_status" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED');
CREATE TYPE "remind_type" AS ENUM ('BEFORE_DUE', 'OVERDUE');

ALTER TABLE "audit_logs" ALTER COLUMN "channel" TYPE "audit_channel" USING upper("channel")::"audit_channel";
-- Loại đối tượng không kèm mã đối tượng thì đã nằm trong tên hành động (setting.update, score.export…).
UPDATE "audit_logs" SET "target_type" = NULL WHERE "target_id" IS NULL AND "target_type" IS NOT NULL;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_check_1" CHECK (("target_type" IS NULL) OR ("target_id" IS NOT NULL));

ALTER TABLE "backups" ALTER COLUMN "trigger" TYPE "backup_trigger" USING upper("trigger")::"backup_trigger";
UPDATE "backups" SET "object_key" = NULL WHERE "status" <> 'SUCCESS' AND "object_key" IS NOT NULL;
UPDATE "backups" SET "finished_at" = "started_at" WHERE "status" <> 'RUNNING' AND "finished_at" IS NULL;
ALTER TABLE "backups" ADD CONSTRAINT "backups_check_1" CHECK (("status" = 'SUCCESS') = ("object_key" IS NOT NULL)),
  ADD CONSTRAINT "backups_check_2" CHECK (("status" = 'RUNNING') = ("finished_at" IS NULL));

ALTER TABLE "contact_replies" ALTER COLUMN "channel" TYPE "reply_channel" USING "channel"::"reply_channel";
UPDATE "contact_replies" SET "sent_ok" = NULL WHERE "channel" = 'PHONE';
ALTER TABLE "contact_replies" ADD CONSTRAINT "contact_replies_check_1" CHECK ("channel" = 'EMAIL' OR "sent_ok" IS NULL);

-- ───────── Loại tin thông báo ─────────
CREATE TABLE "notification_categories" (
  "code" VARCHAR(40) NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "reason" VARCHAR(200) NOT NULL,
  "opt_out" BOOLEAN NOT NULL DEFAULT true,
  "managed_by_agent" BOOLEAN NOT NULL DEFAULT false,
  CONSTRAINT "notification_categories_pkey" PRIMARY KEY ("code")
);
INSERT INTO notification_categories (code, name, reason, opt_out, managed_by_agent) VALUES
  ('event_reminder', 'Nhắc sự kiện sắp diễn ra', 'bạn thuộc đối tượng của sự kiện này', true, false),
  ('important_announcement', 'Thông báo quan trọng', 'bạn thuộc đối tượng của thông báo quan trọng này', true, false),
  ('task_assigned', 'Việc được giao', 'bạn được giao việc này', true, false),
  ('task_reminder', 'Nhắc hạn việc', 'bạn có việc sắp tới hạn hoặc quá hạn', true, false),
  ('substitution', 'Dạy thay', 'bạn được sắp dạy thay hoặc tiết của bạn có người dạy thay', true, false),
  ('quiz_opened', 'Trắc nghiệm ôn tập mới mở', 'em thuộc đối tượng làm bài này', true, false),
  ('post_review', 'Bài viết được duyệt hoặc bị từ chối', 'bạn là tác giả bài viết này', true, false),
  ('contact_new', 'Liên hệ mới gửi tới nhà trường', 'bạn phụ trách trả lời liên hệ', true, false),
  ('system_alert', 'Cảnh báo hệ thống', 'bạn là quản trị hệ thống', false, false),
  ('brief', 'Bản tin sáng', 'bạn đã chọn nhận bản tin sáng qua email', true, true),
  ('task_digest', 'Bản tin tuần giao việc', 'bạn đã chọn nhận bản tin tuần qua email', true, true),
  ('library_candidates', 'Đề xuất tài liệu mới của trợ lý thư viện', 'bạn duyệt tài liệu cho Thư viện số', true, false),
  ('library_flag', 'Tài liệu thư viện tự ẩn vì có vấn đề', 'bạn duyệt tài liệu cho Thư viện số', true, false);

ALTER TABLE "notifications" RENAME COLUMN "category" TO "category_code";
ALTER TABLE "notifications" ALTER COLUMN "channel" TYPE "notify_channel" USING upper("channel")::"notify_channel";
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_category_code_fkey" FOREIGN KEY ("category_code") REFERENCES "notification_categories"("code") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "notifications_check_1" CHECK (("ref_type" IS NULL) = ("ref_id" IS NULL));

ALTER TABLE "notification_preferences" RENAME COLUMN "category" TO "category_code";
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_category_code_fkey" FOREIGN KEY ("category_code") REFERENCES "notification_categories"("code") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "email_deliveries" RENAME COLUMN "category" TO "category_code";
ALTER INDEX "email_deliveries_user_id_category_ref_type_ref_id_mark_key" RENAME TO "email_deliveries_user_id_category_code_ref_type_ref_id_mark_key";
ALTER TABLE "email_deliveries" DROP CONSTRAINT "email_deliveries_status_check", DROP CONSTRAINT "email_deliveries_attempts_check";
ALTER TABLE "email_deliveries" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "email_deliveries" ALTER COLUMN "status" TYPE "delivery_status" USING "status"::"delivery_status";
ALTER TABLE "email_deliveries" ALTER COLUMN "status" SET DEFAULT 'QUEUED';
UPDATE "email_deliveries" SET "sent_at" = NULL WHERE "status" <> 'SENT' AND "sent_at" IS NOT NULL;
UPDATE "email_deliveries" SET "sent_at" = "updated_at" WHERE "status" = 'SENT' AND "sent_at" IS NULL;
ALTER TABLE "email_deliveries" ADD CONSTRAINT "email_deliveries_category_code_fkey" FOREIGN KEY ("category_code") REFERENCES "notification_categories"("code") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "email_deliveries_check_1" CHECK ("attempts" >= 0),
  ADD CONSTRAINT "email_deliveries_check_2" CHECK (("status" = 'SENT') = ("sent_at" IS NOT NULL));

-- ───────── Thông báo, sự kiện: khối là khoá ngoại, mốc nhắc là bảng con ─────────
ALTER TABLE "announcements" ADD COLUMN "grade_id" BIGINT;
UPDATE "announcements" a SET "grade_id" = g."id" FROM "grades" g WHERE g."level" = a."grade_level";
ALTER TABLE "announcements" DROP CONSTRAINT "announcements_audience_target";
ALTER TABLE "announcements" DROP COLUMN "grade_level";
UPDATE "announcements" SET "expires_at" = NULL WHERE "expires_at" <= "publish_at";
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "announcements_check_1" CHECK (("audience" = 'GRADE') = ("grade_id" IS NOT NULL)),
  ADD CONSTRAINT "announcements_check_2" CHECK (("audience" = 'CLASS') = ("class_id" IS NOT NULL)),
  ADD CONSTRAINT "announcements_check_3" CHECK ("expires_at" IS NULL OR "expires_at" > "publish_at");

ALTER TABLE "events" ADD COLUMN "grade_id" BIGINT;
UPDATE "events" e SET "grade_id" = g."id" FROM "grades" g WHERE g."level" = e."grade_level";
CREATE TABLE "event_remind_offsets" (
  "event_id" BIGINT NOT NULL,
  "offset_minutes" INTEGER NOT NULL,
  CONSTRAINT "event_remind_offsets_pkey" PRIMARY KEY ("event_id", "offset_minutes"),
  CONSTRAINT "event_remind_offsets_check_1" CHECK ("offset_minutes" IN (60, 180, 1440, 2880, 10080)),
  CONSTRAINT "event_remind_offsets_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "event_remind_offsets" ("event_id", "offset_minutes") SELECT DISTINCT e."id", o FROM "events" e, unnest(e."remind_offsets") o;
ALTER TABLE "events" DROP CONSTRAINT "events_audience_target", DROP CONSTRAINT "events_remind_offsets_check";
ALTER TABLE "events" DROP COLUMN "grade_level", DROP COLUMN "remind_offsets";
ALTER TABLE "events" ADD CONSTRAINT "events_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "events_check_1" CHECK ("end_at" >= "start_at"),
  ADD CONSTRAINT "events_check_2" CHECK (("audience" = 'GRADE') = ("grade_id" IS NOT NULL)),
  ADD CONSTRAINT "events_check_3" CHECK (("audience" = 'CLASS') = ("class_id" IS NOT NULL));

CREATE FUNCTION trg_event_offsets_max2() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT count(*) FROM event_remind_offsets WHERE event_id = NEW.event_id) > 2 THEN
    RAISE EXCEPTION 'Mỗi sự kiện tối đa 2 mốc nhắc' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER event_remind_offsets_max2 AFTER INSERT ON event_remind_offsets
  FOR EACH ROW EXECUTE FUNCTION trg_event_offsets_max2();

-- ───────── Công việc: trạng thái chung tính từ người nhận và hạn ─────────
ALTER TABLE "tasks" ADD COLUMN "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP;
UPDATE "tasks" t SET "created_at" = least(
  coalesce((SELECT min(l."created_at") FROM "audit_logs" l WHERE l."action" = 'task.create' AND l."target_type" = 'task' AND l."target_id" = t."id"),
           (SELECT min(a."created_at") FROM "task_assignees" a WHERE a."task_id" = t."id"), t."created_at"),
  t."due_at" - interval '1 minute');
DROP TRIGGER "tasks_first_assignee" ON "tasks";
DROP FUNCTION tasks_first_assignee();
-- Người nhận đầu tiên luôn đã có trong task_assignees; thêm phòng khi thiếu.
INSERT INTO "task_assignees" ("task_id", "user_id", "status", "completed_at")
  SELECT t."id", t."assignee_id", CASE WHEN t."status" = 'DONE' THEN 'DONE' ELSE 'TODO' END::"assignee_status", CASE WHEN t."status" = 'DONE' THEN coalesce(t."completed_at", now()) END
  FROM "tasks" t WHERE NOT EXISTS (SELECT 1 FROM "task_assignees" a WHERE a."task_id" = t."id")
  ON CONFLICT DO NOTHING;
DROP INDEX "tasks_assignee_id_due_at_idx";
DROP INDEX "tasks_status_due_at_idx";
ALTER TABLE "tasks" DROP COLUMN "assignee_id", DROP COLUMN "status", DROP COLUMN "completed_at";
CREATE INDEX "tasks_due_at_idx" ON "tasks"("due_at");
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_check_1" CHECK ("due_at" > "created_at");
DROP TYPE "TaskStatus";

UPDATE "task_assignees" SET "completed_at" = now() WHERE "status" = 'DONE' AND "completed_at" IS NULL;
UPDATE "task_assignees" SET "completed_at" = NULL WHERE "status" <> 'DONE' AND "completed_at" IS NOT NULL;
ALTER TABLE "task_assignees" ADD CONSTRAINT "task_assignees_check_1" CHECK (("status" = 'DONE') = ("completed_at" IS NOT NULL));

CREATE TABLE "task_reminders_new" (
  "assignee_id" BIGINT NOT NULL,
  "remind_type" "remind_type" NOT NULL,
  "sent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "task_reminders_new" SELECT a."id", r."remind_type"::"remind_type", r."sent_at"
  FROM "task_reminders" r JOIN "task_assignees" a ON a."task_id" = r."task_id" AND a."user_id" = r."user_id";
DROP TABLE "task_reminders";
ALTER TABLE "task_reminders_new" RENAME TO "task_reminders";
ALTER TABLE "task_reminders" ADD CONSTRAINT "task_reminders_pkey" PRIMARY KEY ("assignee_id", "remind_type"),
  ADD CONSTRAINT "task_reminders_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "task_assignees"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "task_submissions" DROP COLUMN "task_id";

ALTER TABLE "task_comments" ALTER COLUMN "task_id" DROP NOT NULL;
UPDATE "task_comments" SET "task_id" = NULL WHERE "assignee_id" IS NOT NULL;
DROP INDEX "task_comments_task_id_assignee_id_created_at_idx";
CREATE INDEX "task_comments_task_id_idx" ON "task_comments"("task_id");
CREATE INDEX "task_comments_assignee_id_idx" ON "task_comments"("assignee_id");
ALTER TABLE "task_comments" ADD CONSTRAINT "task_comments_check_1" CHECK (num_nonnulls("task_id", "assignee_id") = 1);

-- ───────── Trợ lý AI ─────────
-- Nguồn và danh sách tool của lượt đã có trong nhật ký agent.chat (run_id).
ALTER TABLE "agent_feedback" DROP COLUMN "source", DROP COLUMN "tools";
UPDATE "agent_feedback" SET "reason" = NULL WHERE "rating" <> 'DOWN';
ALTER TABLE "agent_feedback" ADD CONSTRAINT "agent_feedback_check_1" CHECK ("rating" = 'DOWN' OR "reason" IS NULL);

ALTER TABLE "agent_preferences" DROP CONSTRAINT "agent_preferences_time_check", DROP CONSTRAINT "agent_preferences_channel_check";
ALTER TABLE "agent_preferences" RENAME COLUMN "time" TO "send_time";
ALTER TABLE "agent_preferences" ALTER COLUMN "send_time" DROP DEFAULT, ALTER COLUMN "channel" DROP DEFAULT;
ALTER TABLE "agent_preferences" ALTER COLUMN "send_time" TYPE TIME USING "send_time"::time, ALTER COLUMN "channel" TYPE "pref_channel" USING upper("channel")::"pref_channel";
ALTER TABLE "agent_preferences" ALTER COLUMN "send_time" SET DEFAULT '06:30', ALTER COLUMN "channel" SET DEFAULT 'AUTO';

CREATE TABLE "agent_routine_weekdays" (
  "routine_id" BIGINT NOT NULL,
  "weekday" SMALLINT NOT NULL,
  CONSTRAINT "agent_routine_weekdays_pkey" PRIMARY KEY ("routine_id", "weekday"),
  CONSTRAINT "agent_routine_weekdays_check_1" CHECK ("weekday" BETWEEN 1 AND 7),
  CONSTRAINT "agent_routine_weekdays_routine_id_fkey" FOREIGN KEY ("routine_id") REFERENCES "agent_routines"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "agent_routine_weekdays" ("routine_id", "weekday") SELECT DISTINCT r."id", d FROM "agent_routines" r, unnest(r."weekdays") d WHERE r."frequency" = 'WEEKLY';
ALTER TABLE "agent_routines" DROP CONSTRAINT "agent_routines_time_check", DROP CONSTRAINT "agent_routines_channel_check", DROP CONSTRAINT "agent_routines_weekdays_check";
ALTER TABLE "agent_routines" RENAME CONSTRAINT "agent_routines_fail_count_check" TO "agent_routines_check_1";
ALTER TABLE "agent_routines" DROP COLUMN "weekdays";
ALTER TABLE "agent_routines" RENAME COLUMN "time" TO "run_time";
ALTER TABLE "agent_routines" ALTER COLUMN "channel" DROP DEFAULT;
ALTER TABLE "agent_routines" ALTER COLUMN "run_time" TYPE TIME USING "run_time"::time, ALTER COLUMN "channel" TYPE "pref_channel" USING upper("channel")::"pref_channel";
ALTER TABLE "agent_routines" ALTER COLUMN "channel" SET DEFAULT 'AUTO';
