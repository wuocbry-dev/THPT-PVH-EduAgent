-- Mạng xã hội và hồ sơ trường theo dạng chuẩn 3:
--  - social_channels: kênh → cách đăng (bỏ cột mode lặp ở từng bài).
--  - occasions: gộp dịp có sẵn (có code) và dịp riêng của trường; bỏ bảng bật/tắt riêng.
--  - social_posts: một khoá ngoại tới dịp; loại nguồn suy từ khoá ngoại; ô chữ của ảnh thẻ thành từng dòng.
--  - school_profile: thêm tên, địa chỉ, điện thoại, email (trước đây nằm ở system_settings).

CREATE TABLE "social_channels" (
  "code" "social_channel" NOT NULL,
  "name" VARCHAR(50) NOT NULL,
  "publish_mode" "social_publish_mode" NOT NULL,
  CONSTRAINT "social_channels_pkey" PRIMARY KEY ("code")
);
INSERT INTO "social_channels" ("code", "name", "publish_mode") VALUES ('FACEBOOK', 'Facebook Fanpage', 'API'), ('ZALO', 'Zalo OA', 'MANUAL');
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_channel_fkey" FOREIGN KEY ("channel") REFERENCES "social_channels"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "social_accounts_connected_by_idx" ON "social_accounts"("connected_by");

-- Dịp lễ
CREATE TYPE "occasion_tone" AS ENUM ('CELEBRATE', 'SOLEMN');
ALTER TABLE "social_occasions" DROP CONSTRAINT "social_occasions_tone", DROP CONSTRAINT "social_occasions_date", DROP CONSTRAINT "social_occasions_title";
ALTER TABLE "social_occasions" RENAME TO "occasions";
ALTER SEQUENCE "social_occasions_id_seq" RENAME TO "occasions_id_seq";
ALTER TABLE "occasions" RENAME CONSTRAINT "social_occasions_pkey" TO "occasions_pkey";
ALTER TABLE "occasions" DROP CONSTRAINT "social_occasions_created_by_fkey";
ALTER TABLE "occasions" ADD COLUMN "code" VARCHAR(40), ALTER COLUMN "created_by" DROP NOT NULL, ALTER COLUMN "year" TYPE SMALLINT, ALTER COLUMN "tone" DROP DEFAULT;
ALTER TABLE "occasions" ALTER COLUMN "tone" TYPE "occasion_tone" USING upper("tone")::"occasion_tone", ALTER COLUMN "tone" SET DEFAULT 'CELEBRATE';
ALTER TABLE "occasions" ADD CONSTRAINT "occasions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "occasions_check_1" CHECK ("month" BETWEEN 1 AND 12),
  ADD CONSTRAINT "occasions_check_2" CHECK ("day" BETWEEN 1 AND 31);
CREATE UNIQUE INDEX "occasions_code_key" ON "occasions"("code");
CREATE INDEX "occasions_created_by_idx" ON "occasions"("created_by");
INSERT INTO "occasions" ("code", "title", "calendar", "month", "day", "tone", "motif", "enabled", "note", "updated_at") VALUES
  ('new_year', 'Tết Dương lịch', 'SOLAR', 1, 1, 'CELEBRATE', 'generic', true, NULL, now()),
  ('student_day', 'Ngày truyền thống học sinh, sinh viên Việt Nam', 'SOLAR', 1, 9, 'CELEBRATE', 'youth', true, NULL, now()),
  ('lunar_new_year_eve', 'Giao thừa', 'LUNAR', 12, 30, 'CELEBRATE', 'tet', false, 'Ngày cuối cùng của năm âm lịch (29 hoặc 30 tháng Chạp)', now()),
  ('lunar_new_year', 'Tết Nguyên đán', 'LUNAR', 1, 1, 'CELEBRATE', 'tet', true, NULL, now()),
  ('lantern_festival', 'Rằm tháng Giêng (Tết Nguyên tiêu)', 'LUNAR', 1, 15, 'CELEBRATE', 'lantern', false, NULL, now()),
  ('party_founding', 'Ngày thành lập Đảng Cộng sản Việt Nam', 'SOLAR', 2, 3, 'CELEBRATE', 'flag', true, NULL, now()),
  ('womens_day', 'Ngày Quốc tế Phụ nữ', 'SOLAR', 3, 8, 'CELEBRATE', 'ao_dai', true, NULL, now()),
  ('youth_union_day', 'Ngày thành lập Đoàn TNCS Hồ Chí Minh', 'SOLAR', 3, 26, 'CELEBRATE', 'youth', true, NULL, now()),
  ('hung_kings', 'Giỗ Tổ Hùng Vương', 'LUNAR', 3, 10, 'SOLEMN', 'bronze_drum', true, NULL, now()),
  ('reunification_day', 'Ngày Giải phóng miền Nam, thống nhất đất nước', 'SOLAR', 4, 30, 'CELEBRATE', 'flag', true, NULL, now()),
  ('labour_day', 'Ngày Quốc tế Lao động', 'SOLAR', 5, 1, 'CELEBRATE', 'generic', false, NULL, now()),
  ('dien_bien_phu', 'Ngày Chiến thắng Điện Biên Phủ', 'SOLAR', 5, 7, 'CELEBRATE', 'flag', false, NULL, now()),
  ('ho_chi_minh_birthday', 'Ngày sinh Chủ tịch Hồ Chí Minh', 'SOLAR', 5, 19, 'SOLEMN', 'flag', true, NULL, now()),
  ('childrens_day', 'Ngày Quốc tế Thiếu nhi', 'SOLAR', 6, 1, 'CELEBRATE', 'children', false, NULL, now()),
  ('war_invalids_martyrs', 'Ngày Thương binh – Liệt sĩ', 'SOLAR', 7, 27, 'SOLEMN', 'remembrance', true, NULL, now()),
  ('august_revolution', 'Ngày Cách mạng Tháng Tám', 'SOLAR', 8, 19, 'CELEBRATE', 'flag', false, NULL, now()),
  ('national_day', 'Quốc khánh nước Cộng hoà xã hội chủ nghĩa Việt Nam', 'SOLAR', 9, 2, 'CELEBRATE', 'flag', true, NULL, now()),
  ('school_opening', 'Lễ khai giảng năm học mới', 'SOLAR', 9, 5, 'CELEBRATE', 'school_drum', true, 'Theo thông lệ (5/9). Năm nào trường khai giảng ngày khác: tắt dịp này và thêm dịp riêng một lần.', now()),
  ('mid_autumn', 'Tết Trung thu', 'LUNAR', 8, 15, 'CELEBRATE', 'lantern', true, NULL, now()),
  ('vietnam_womens_day', 'Ngày Phụ nữ Việt Nam', 'SOLAR', 10, 20, 'CELEBRATE', 'ao_dai', true, NULL, now()),
  ('teachers_day', 'Ngày Nhà giáo Việt Nam', 'SOLAR', 11, 20, 'CELEBRATE', 'teacher', true, NULL, now()),
  ('army_day', 'Ngày thành lập Quân đội nhân dân Việt Nam', 'SOLAR', 12, 22, 'CELEBRATE', 'flag', true, NULL, now());
UPDATE "occasions" o SET "enabled" = s."enabled" FROM "social_occasion_settings" s WHERE s."occasion_key" = o."code";
DROP TABLE "social_occasion_settings";

-- Nháp soạn sẵn
ALTER TABLE "social_occasion_suggestions" DROP CONSTRAINT "social_occasion_suggestions_occasion", DROP CONSTRAINT "social_occasion_suggestions_ready_draft",
  DROP CONSTRAINT "social_occasion_suggestions_custom_occasion_id_fkey";
ALTER TABLE "social_occasion_suggestions" RENAME TO "occasion_suggestions";
ALTER SEQUENCE "social_occasion_suggestions_id_seq" RENAME TO "occasion_suggestions_id_seq";
ALTER TABLE "occasion_suggestions" RENAME CONSTRAINT "social_occasion_suggestions_pkey" TO "occasion_suggestions_pkey";
ALTER TABLE "occasion_suggestions" RENAME CONSTRAINT "social_occasion_suggestions_used_by_fkey" TO "occasion_suggestions_used_by_fkey";
ALTER TABLE "occasion_suggestions" RENAME CONSTRAINT "social_occasion_suggestions_social_post_id_fkey" TO "occasion_suggestions_social_post_id_fkey";
ALTER TABLE "occasion_suggestions" ADD COLUMN "occasion_id" BIGINT;
UPDATE "occasion_suggestions" s SET "occasion_id" = COALESCE(s."custom_occasion_id", (SELECT o."id" FROM "occasions" o WHERE o."code" = s."occasion_key"));
DELETE FROM "occasion_suggestions" WHERE "occasion_id" IS NULL; -- khoá dịp không còn trong danh sách
DROP INDEX "social_occasion_suggestions_occurs_on_status_idx";
ALTER TABLE "occasion_suggestions" ALTER COLUMN "occasion_id" SET NOT NULL, DROP COLUMN "occasion_key", DROP COLUMN "custom_occasion_id";
ALTER TABLE "occasion_suggestions" ADD CONSTRAINT "occasion_suggestions_check_1" CHECK (("status" = 'READY') <= ("draft" IS NOT NULL)),
  ADD CONSTRAINT "occasion_suggestions_occasion_id_fkey" FOREIGN KEY ("occasion_id") REFERENCES "occasions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
CREATE UNIQUE INDEX "occasion_suggestions_occasion_id_occurs_on_stage_key" ON "occasion_suggestions"("occasion_id", "occurs_on", "stage");
CREATE INDEX "occasion_suggestions_used_by_idx" ON "occasion_suggestions"("used_by");
CREATE INDEX "occasion_suggestions_social_post_id_idx" ON "occasion_suggestions"("social_post_id");

-- Ô chữ của ảnh thẻ
CREATE TABLE "social_post_card_fields" (
  "social_post_id" BIGINT NOT NULL,
  "field_key" VARCHAR(30) NOT NULL,
  "value" VARCHAR(500) NOT NULL,
  CONSTRAINT "social_post_card_fields_pkey" PRIMARY KEY ("social_post_id", "field_key"),
  CONSTRAINT "social_post_card_fields_social_post_id_fkey" FOREIGN KEY ("social_post_id") REFERENCES "social_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "social_post_card_fields" SELECT p."id", f.key, f.value FROM "social_posts" p CROSS JOIN LATERAL jsonb_each_text(p."card_fields") f WHERE f.value <> '';

-- Bài mạng xã hội
DROP TRIGGER "social_posts_clear_occasion" ON "social_posts";
DROP FUNCTION "social_posts_clear_occasion"();
ALTER TABLE "social_posts" DROP CONSTRAINT "social_posts_source", DROP CONSTRAINT "social_posts_occasion", ADD COLUMN "occasion_id" BIGINT;
UPDATE "social_posts" p SET "occasion_id" = COALESCE(p."custom_occasion_id", (SELECT o."id" FROM "occasions" o WHERE o."code" = p."occasion_key"));
UPDATE "social_posts" SET "occasion_date" = NULL WHERE "occasion_id" IS NULL;
DROP INDEX "social_posts_status_publish_at_idx";
DROP INDEX "social_posts_one_scheduled";
ALTER TABLE "social_posts" DROP COLUMN "source_kind", DROP COLUMN "card_fields", DROP COLUMN "occasion_key", DROP COLUMN "custom_occasion_id";
DROP TYPE "SocialSourceKind";
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_occasion_id_fkey" FOREIGN KEY ("occasion_id") REFERENCES "occasions"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "social_posts_check_1" CHECK (num_nonnulls("post_id", "event_id") <= 1),
  ADD CONSTRAINT "social_posts_check_2" CHECK (("occasion_id" IS NULL) = ("occasion_date" IS NULL)),
  ADD CONSTRAINT "social_posts_check_3" CHECK (("status" = 'SCHEDULED') <= ("publish_at" IS NOT NULL));
CREATE UNIQUE INDEX "social_posts_one_active_per_post" ON "social_posts"("post_id") WHERE "status" IN ('SCHEDULED', 'PUBLISHING') AND "post_id" IS NOT NULL;
CREATE INDEX "social_posts_event_id_idx" ON "social_posts"("event_id");
CREATE INDEX "social_posts_occasion_id_idx" ON "social_posts"("occasion_id");
CREATE INDEX "social_posts_card_media_id_idx" ON "social_posts"("card_media_id");
CREATE INDEX "social_posts_created_by_idx" ON "social_posts"("created_by");
CREATE INDEX "social_posts_scheduled_by_idx" ON "social_posts"("scheduled_by");
ALTER TABLE "social_post_media" DROP CONSTRAINT "social_post_media_position"; -- số ảnh kiểm ở dịch vụ (tối đa 3)
CREATE INDEX "social_post_media_media_id_idx" ON "social_post_media"("media_id");

-- Kênh đăng của bài
DROP INDEX "social_post_targets_status_idx";
ALTER TABLE "social_post_targets" DROP COLUMN "mode", DROP CONSTRAINT "social_post_targets_zalo_title",
  ADD CONSTRAINT "social_post_targets_channel_fkey" FOREIGN KEY ("channel") REFERENCES "social_channels"("code") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "social_post_targets" RENAME CONSTRAINT "social_post_targets_attempts" TO "social_post_targets_check_1";
CREATE INDEX "social_post_targets_channel_idx" ON "social_post_targets"("channel");
CREATE INDEX "social_post_targets_done_by_idx" ON "social_post_targets"("done_by");

-- Hồ sơ trường: một dòng luôn có
ALTER TABLE "school_profile" ADD COLUMN "name" VARCHAR(200), ADD COLUMN "address" VARCHAR(300), ADD COLUMN "phone" VARCHAR(30), ADD COLUMN "email" VARCHAR(150);
INSERT INTO "school_profile" ("id", "updated_at") VALUES (1, now()) ON CONFLICT ("id") DO NOTHING;
UPDATE "school_profile" SET
  "name" = COALESCE((SELECT "value" FROM "system_settings" WHERE "key" = 'school.name'), 'Trường THPT Phan Văn Hớn'),
  "address" = (SELECT "value" FROM "system_settings" WHERE "key" = 'school.address'),
  "phone" = (SELECT "value" FROM "system_settings" WHERE "key" = 'school.phone'),
  "email" = (SELECT "value" FROM "system_settings" WHERE "key" = 'school.email');
DELETE FROM "system_settings" WHERE "key" IN ('school.name', 'school.address', 'school.phone', 'school.email');
ALTER TABLE "school_profile" ALTER COLUMN "name" SET NOT NULL;
ALTER TABLE "school_profile" RENAME CONSTRAINT "school_profile_single" TO "school_profile_check_1";
ALTER TABLE "school_profile" DROP CONSTRAINT "school_profile_founded";
CREATE INDEX "school_profile_updated_by_idx" ON "school_profile"("updated_by");
