-- AlterTable
ALTER TABLE "quizzes" ADD COLUMN     "closes_at" TIMESTAMPTZ,
ADD COLUMN     "notified_at" TIMESTAMPTZ,
ADD COLUMN     "opens_at" TIMESTAMPTZ;


-- Bài đã công bố trước bước 37 coi như đã báo (không gửi thông báo hàng loạt cho bài cũ).
UPDATE "quizzes" SET "notified_at" = COALESCE("published_at", now()) WHERE "status" = 'PUBLISHED';

ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_window_check" CHECK ("opens_at" IS NULL OR "closes_at" IS NULL OR "closes_at" > "opens_at");
