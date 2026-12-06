-- CreateEnum
CREATE TYPE "SocialOccasionCalendar" AS ENUM ('SOLAR', 'LUNAR');

-- CreateEnum
CREATE TYPE "SocialSuggestionStage" AS ENUM ('D7', 'D1');

-- CreateEnum
CREATE TYPE "SocialSuggestionStatus" AS ENUM ('READY', 'FAILED', 'USED', 'DISMISSED');

-- AlterTable
ALTER TABLE "social_posts" ADD COLUMN     "card_motif" VARCHAR(30),
ADD COLUMN     "custom_occasion_id" BIGINT,
ADD COLUMN     "occasion_date" DATE,
ADD COLUMN     "occasion_key" VARCHAR(40);

-- CreateTable
CREATE TABLE "social_occasions" (
    "id" BIGSERIAL NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "calendar" "SocialOccasionCalendar" NOT NULL,
    "month" SMALLINT NOT NULL,
    "day" SMALLINT NOT NULL,
    "year" INTEGER,
    "tone" VARCHAR(20) NOT NULL DEFAULT 'celebrate',
    "motif" VARCHAR(30) NOT NULL DEFAULT 'generic',
    "note" VARCHAR(300),
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "social_occasions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_occasion_settings" (
    "occasion_key" VARCHAR(40) NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updated_by" BIGINT,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "social_occasion_settings_pkey" PRIMARY KEY ("occasion_key")
);

-- CreateTable
CREATE TABLE "social_occasion_suggestions" (
    "id" BIGSERIAL NOT NULL,
    "occasion_key" VARCHAR(40),
    "custom_occasion_id" BIGINT,
    "occurs_on" DATE NOT NULL,
    "stage" "SocialSuggestionStage" NOT NULL,
    "status" "SocialSuggestionStatus" NOT NULL,
    "draft" JSONB,
    "fail_reason" VARCHAR(300),
    "used_by" BIGINT,
    "social_post_id" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "social_occasion_suggestions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "school_profile" (
    "id" INTEGER NOT NULL DEFAULT 1,
    "founded_year" INTEGER,
    "motto" VARCHAR(150),
    "traditions" VARCHAR(600),
    "achievements" VARCHAR(600),
    "voice" VARCHAR(300),
    "updated_by" BIGINT,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "school_profile_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "social_occasion_suggestions_occurs_on_status_idx" ON "social_occasion_suggestions"("occurs_on", "status");

-- CreateIndex
CREATE INDEX "social_posts_occasion_key_occasion_date_idx" ON "social_posts"("occasion_key", "occasion_date");

-- CreateIndex
CREATE INDEX "social_posts_custom_occasion_id_occasion_date_idx" ON "social_posts"("custom_occasion_id", "occasion_date");

-- AddForeignKey
-- Xoá dịp riêng: khoá ngoại đặt rỗng custom_occasion_id; trigger social_posts_clear_occasion (bên dưới) đặt rỗng luôn
-- occasion_date để CHECK social_posts_occasion vẫn đúng. Bài mạng xã hội không bị xoá.
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_custom_occasion_id_fkey" FOREIGN KEY ("custom_occasion_id") REFERENCES "social_occasions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_occasions" ADD CONSTRAINT "social_occasions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_occasion_settings" ADD CONSTRAINT "social_occasion_settings_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_occasion_suggestions" ADD CONSTRAINT "social_occasion_suggestions_custom_occasion_id_fkey" FOREIGN KEY ("custom_occasion_id") REFERENCES "social_occasions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_occasion_suggestions" ADD CONSTRAINT "social_occasion_suggestions_used_by_fkey" FOREIGN KEY ("used_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_occasion_suggestions" ADD CONSTRAINT "social_occasion_suggestions_social_post_id_fkey" FOREIGN KEY ("social_post_id") REFERENCES "social_posts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "school_profile" ADD CONSTRAINT "school_profile_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Bước 55: ràng buộc nghiệp vụ.
-- Khoá ngoại tới dịp riêng bị đặt rỗng (dịp riêng bị xoá) → ngày dịp cũng về rỗng. ON DELETE SET NULL chỉ nhận cột của
-- khoá ngoại nên phải làm bằng trigger BEFORE UPDATE (chạy cả với cập nhật do khoá ngoại sinh ra, trước khi kiểm CHECK).
CREATE FUNCTION "social_posts_clear_occasion"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."custom_occasion_id" IS NULL AND OLD."custom_occasion_id" IS NOT NULL AND NEW."occasion_key" IS NULL THEN
    NEW."occasion_date" := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER "social_posts_clear_occasion" BEFORE UPDATE ON "social_posts" FOR EACH ROW EXECUTE FUNCTION "social_posts_clear_occasion"();
-- Bài gắn dịp: cả ba trống, hoặc có ngày và đúng một trong khoá dịp có sẵn / dịp riêng.
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_occasion" CHECK (
  ("occasion_key" IS NULL AND "custom_occasion_id" IS NULL AND "occasion_date" IS NULL)
  OR ("occasion_date" IS NOT NULL AND num_nonnulls("occasion_key", "custom_occasion_id") = 1)
);
-- Dịp riêng: tháng 1–12; ngày dương hợp lệ theo tháng (29/2 cho phép, năm không nhuận lấy 28/2); ngày âm 1–30; năm trong
-- khoảng âm lịch hỗ trợ (1901–2099); giọng chỉ celebrate/solemn.
ALTER TABLE "social_occasions" ADD CONSTRAINT "social_occasions_date" CHECK (
  "month" BETWEEN 1 AND 12
  AND "day" >= 1
  AND (
    ("calendar" = 'LUNAR' AND "day" <= 30)
    OR ("calendar" = 'SOLAR' AND "day" <= CASE WHEN "month" = 2 THEN 29 WHEN "month" IN (4, 6, 9, 11) THEN 30 ELSE 31 END)
  )
  AND ("year" IS NULL OR "year" BETWEEN 1901 AND 2099)
);
ALTER TABLE "social_occasions" ADD CONSTRAINT "social_occasions_tone" CHECK ("tone" IN ('celebrate', 'solemn'));
ALTER TABLE "social_occasions" ADD CONSTRAINT "social_occasions_title" CHECK (length(btrim("title")) > 0);
-- Nháp soạn sẵn: đúng một nguồn dịp; duy nhất (dịp, ngày, mốc) – chống soạn trùng khi hai lượt quét chạy cùng lúc.
ALTER TABLE "social_occasion_suggestions" ADD CONSTRAINT "social_occasion_suggestions_occasion" CHECK (num_nonnulls("occasion_key", "custom_occasion_id") = 1);
CREATE UNIQUE INDEX "social_occasion_suggestions_once" ON "social_occasion_suggestions" (
  (COALESCE("occasion_key", 'custom:' || "custom_occasion_id"::text)), "occurs_on", "stage"
);
-- Nháp sẵn sàng phải có nội dung.
ALTER TABLE "social_occasion_suggestions" ADD CONSTRAINT "social_occasion_suggestions_ready_draft" CHECK ("status" <> 'READY' OR "draft" IS NOT NULL);
-- Hồ sơ trường: một dòng.
ALTER TABLE "school_profile" ADD CONSTRAINT "school_profile_single" CHECK ("id" = 1);
ALTER TABLE "school_profile" ADD CONSTRAINT "school_profile_founded" CHECK ("founded_year" IS NULL OR "founded_year" BETWEEN 1800 AND 2100);
