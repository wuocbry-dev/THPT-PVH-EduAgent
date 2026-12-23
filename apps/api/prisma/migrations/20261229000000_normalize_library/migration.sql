-- Chuẩn hoá nhóm thư viện số: tệp là dòng của private_files, ảnh bìa là dòng của media, khối là khoá ngoại, danh sách tách thành
-- bảng con; chuỗi bỏ dấu, tổng lượt đọc, số đề xuất của lượt tìm và nhãn nhân sự của báo cáo tính lúc đọc. Giữ nguyên dữ liệu.

-- ───────── Tìm không dấu ─────────
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS unaccent;
-- unaccent() không IMMUTABLE nên không dùng được trong chỉ mục biểu thức; bọc lại với từ điển cố định.
CREATE OR REPLACE FUNCTION f_unaccent(text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE STRICT
AS $$ SELECT lower(public.unaccent('public.unaccent'::regdictionary, $1)) $$;
COMMENT ON FUNCTION f_unaccent(text) IS 'Chuỗi viết thường, bỏ dấu (đ → d) – dùng cho chỉ mục tìm kiếm không dấu';

-- ───────── Nguồn ─────────
CREATE TABLE "library_source_catalog_urls" (
  "source_id" BIGINT NOT NULL,
  "url" VARCHAR(1000) NOT NULL,
  CONSTRAINT "library_source_catalog_urls_pkey" PRIMARY KEY ("source_id", "url"),
  CONSTRAINT "library_source_catalog_urls_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "library_sources"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "library_source_catalog_urls_check_1" CHECK ("url" LIKE 'https://%')
);
INSERT INTO "library_source_catalog_urls" SELECT DISTINCT s."id", u FROM "library_sources" s, unnest(s."catalog_urls") u WHERE u LIKE 'https://%';
ALTER TABLE "library_sources" DROP COLUMN "catalog_urls";
ALTER TABLE "library_sources" RENAME CONSTRAINT "library_sources_fail_streak" TO "library_sources_check_1";
ALTER TABLE "library_categories" ADD CONSTRAINT "library_categories_check_1" CHECK ("parent_id" IS NULL OR "parent_id" <> "id");
CREATE INDEX "library_categories_parent_id_idx" ON "library_categories"("parent_id");

-- ───────── Tài liệu ─────────
ALTER TABLE "library_items" ADD COLUMN "cover_media_id" BIGINT, ADD COLUMN "grade_id" BIGINT, ADD COLUMN "file_id" BIGINT, ADD COLUMN "pending_file_id" BIGINT;
UPDATE "library_items" i SET "cover_media_id" = m."id" FROM "media" m WHERE i."cover_url" LIKE '%/' || m."storage_key";
UPDATE "library_items" i SET "grade_id" = g."id" FROM "grades" g WHERE g."level" = i."grade_level";
INSERT INTO "private_files" ("storage_key", "purpose", "owner_id", "filename", "mime_type", "size_bytes", "sha256", "status", "created_at")
  SELECT i."file_key", 'LIBRARY', i."submitted_by", left(i."title", 80) || '.' || t."extension", i."file_mime", i."file_size", i."source_sha256", 'READY', i."created_at"
  FROM "library_items" i JOIN "file_types" t ON t."mime_type" = i."file_mime" WHERE i."file_key" IS NOT NULL AND i."file_size" IS NOT NULL;
INSERT INTO "private_files" ("storage_key", "purpose", "owner_id", "filename", "mime_type", "size_bytes", "status", "created_at")
  SELECT i."pending_key", 'LIBRARY', i."submitted_by", left(i."title", 80) || '.' || t."extension", i."pending_mime", i."pending_size", 'PENDING', i."updated_at"
  FROM "library_items" i JOIN "file_types" t ON t."mime_type" = i."pending_mime" WHERE i."pending_key" IS NOT NULL AND i."pending_size" IS NOT NULL;
UPDATE "library_items" i SET "file_id" = f."id" FROM "private_files" f WHERE f."storage_key" = i."file_key";
UPDATE "library_items" i SET "pending_file_id" = f."id" FROM "private_files" f WHERE f."storage_key" = i."pending_key";

CREATE TABLE "library_item_grades" (
  "item_id" BIGINT NOT NULL,
  "grade_id" BIGINT NOT NULL,
  CONSTRAINT "library_item_grades_pkey" PRIMARY KEY ("item_id", "grade_id"),
  CONSTRAINT "library_item_grades_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "library_items"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "library_item_grades_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "library_item_grades_grade_id_idx" ON "library_item_grades"("grade_id");
INSERT INTO "library_item_grades" SELECT DISTINCT i."id", g."id" FROM "library_items" i, unnest(i."grade_levels") l JOIN "grades" g ON g."level" = l;

UPDATE "library_items" SET "reject_reason" = NULL WHERE "status" <> 'REJECTED' AND "reject_reason" IS NOT NULL;
UPDATE "library_items" SET "reject_reason" = 'Không ghi lý do' WHERE "status" = 'REJECTED' AND "reject_reason" IS NULL;
UPDATE "library_items" SET "scout_source_id" = NULL WHERE "origin" <> 'AI_SCOUT' AND "scout_source_id" IS NOT NULL;
-- Các CHECK nhắc tới cột bị bỏ (tệp, khối, lượt đọc) mất theo cột.
ALTER TABLE "library_items" DROP COLUMN "cover_url", DROP COLUMN "file_key", DROP COLUMN "file_mime", DROP COLUMN "file_size",
  DROP COLUMN "pending_key", DROP COLUMN "pending_mime", DROP COLUMN "pending_size", DROP COLUMN "grade_level", DROP COLUMN "grade_levels",
  DROP COLUMN "search_text", DROP COLUMN "scout_type", DROP COLUMN "guidance_checked_at";
ALTER TABLE "library_items" DROP CONSTRAINT "library_items_hidden_check";
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_check_1" CHECK (("kind" = 'LINK') = ("external_url" IS NOT NULL)),
  ADD CONSTRAINT "library_items_check_2" CHECK ("kind" <> 'LINK' OR "file_id" IS NULL),
  ADD CONSTRAINT "library_items_check_3" CHECK (("hidden_reason" IS NULL) = ("hidden_at" IS NULL)),
  ADD CONSTRAINT "library_items_check_4" CHECK (("status" = 'REJECTED') = ("reject_reason" IS NOT NULL)),
  ADD CONSTRAINT "library_items_check_5" CHECK ("origin" = 'AI_SCOUT' OR "scout_source_id" IS NULL),
  ADD CONSTRAINT "library_items_cover_media_id_fkey" FOREIGN KEY ("cover_media_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "library_items_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "library_items_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "private_files"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "library_items_pending_file_id_fkey" FOREIGN KEY ("pending_file_id") REFERENCES "private_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "library_items_file_id_key" ON "library_items"("file_id");
CREATE UNIQUE INDEX "library_items_pending_file_id_key" ON "library_items"("pending_file_id");
CREATE INDEX "library_items_cover_media_id_idx" ON "library_items"("cover_media_id");
CREATE INDEX "library_items_subject_id_idx" ON "library_items"("subject_id");
CREATE INDEX "library_items_grade_id_idx" ON "library_items"("grade_id");
CREATE INDEX "library_items_reviewed_by_idx" ON "library_items"("reviewed_by");
CREATE INDEX "library_items_scout_source_id_idx" ON "library_items"("scout_source_id");
CREATE INDEX "library_items_search_trgm_idx" ON "library_items"
  USING gin (f_unaccent(coalesce("title", '') || ' ' || coalesce("author", '') || ' ' || coalesce("publisher", '') || ' ' || coalesce("description", '')) gin_trgm_ops);

-- ───────── Đoạn văn, lượt đọc, yêu thích, báo cáo ─────────
ALTER TABLE "library_item_chunks" DROP COLUMN "search_text";
CREATE INDEX "library_item_chunks_search_trgm_idx" ON "library_item_chunks" USING gin (f_unaccent("content") gin_trgm_ops);

-- Lượt đọc cũ hơn thời hạn lưu theo ngày đã bị xoá trước đây: dồn phần chênh vào một dòng để tổng lượt đọc không đổi.
DELETE FROM "library_views" WHERE "view_count" <= 0;
INSERT INTO "library_views" ("item_id", "view_date", "view_count")
  SELECT i."id", LEAST(i."created_at"::date, coalesce(min(v."view_date"), i."created_at"::date)) - 1, i."view_count" - coalesce(sum(v."view_count"), 0)
  FROM "library_items" i LEFT JOIN "library_views" v ON v."item_id" = i."id"
  GROUP BY i."id" HAVING i."view_count" > coalesce(sum(v."view_count"), 0);
ALTER TABLE "library_items" DROP COLUMN "view_count";
ALTER TABLE "library_views" DROP CONSTRAINT "library_views_count_check", ALTER COLUMN "view_count" DROP DEFAULT,
  ADD CONSTRAINT "library_views_check_1" CHECK ("view_count" > 0);
ALTER TABLE "library_reading_progress" RENAME CONSTRAINT "library_reading_progress_position_check" TO "library_reading_progress_check_1";
CREATE INDEX "library_favorites_item_id_idx" ON "library_favorites"("item_id");
CREATE INDEX "library_reading_progress_item_id_idx" ON "library_reading_progress"("item_id");
ALTER TABLE "library_reports" DROP COLUMN "staff";
CREATE INDEX "library_reports_reporter_id_idx" ON "library_reports"("reporter_id");

-- ───────── Lượt tìm ─────────
ALTER TABLE "library_scout_runs" ADD COLUMN "grade_id" BIGINT;
UPDATE "library_scout_runs" r SET "grade_id" = g."id" FROM "grades" g WHERE g."level" = r."grade_level";
UPDATE "library_scout_runs" SET "requested" = 1 WHERE "requested" <= 0;
ALTER TABLE "library_scout_runs" DROP COLUMN "proposed", DROP COLUMN "discarded", DROP COLUMN "grade_level";
ALTER TABLE "library_scout_runs" ADD CONSTRAINT "library_scout_runs_check_1" CHECK ("run_count" <= "requested"),
  ADD CONSTRAINT "library_scout_runs_check_2" CHECK ("requested" > 0),
  ADD CONSTRAINT "library_scout_runs_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "library_scout_runs_requested_by_idx" ON "library_scout_runs"("requested_by");
CREATE INDEX "library_scout_runs_subject_id_idx" ON "library_scout_runs"("subject_id");
CREATE INDEX "library_scout_runs_grade_id_idx" ON "library_scout_runs"("grade_id");

-- ───────── Đề xuất ─────────
CREATE TABLE "library_candidate_grades" (
  "candidate_id" BIGINT NOT NULL,
  "grade_id" BIGINT NOT NULL,
  CONSTRAINT "library_candidate_grades_pkey" PRIMARY KEY ("candidate_id", "grade_id"),
  CONSTRAINT "library_candidate_grades_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "library_candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "library_candidate_grades_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "library_candidate_grades_grade_id_idx" ON "library_candidate_grades"("grade_id");
INSERT INTO "library_candidate_grades" SELECT DISTINCT c."id", g."id" FROM "library_candidates" c, unnest(c."grade_levels") l JOIN "grades" g ON g."level" = l;

CREATE TABLE "library_candidate_points" (
  "candidate_id" BIGINT NOT NULL,
  "seq" SMALLINT NOT NULL,
  "content" VARCHAR(500) NOT NULL,
  "page" INTEGER,
  "quote" VARCHAR(200),
  CONSTRAINT "library_candidate_points_pkey" PRIMARY KEY ("candidate_id", "seq"),
  CONSTRAINT "library_candidate_points_candidate_id_fkey" FOREIGN KEY ("candidate_id") REFERENCES "library_candidates"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "library_candidate_points" ("candidate_id", "seq", "content", "page", "quote")
  SELECT c."id", p.n, left(p.v->>'text', 500), (p.v->>'page')::int, left(p.v->>'quote', 200)
  FROM "library_candidates" c, jsonb_array_elements(c."points") WITH ORDINALITY AS p(v, n) WHERE p.v->>'text' IS NOT NULL;

ALTER TABLE "library_candidates" ADD COLUMN "grade_id" BIGINT, ADD COLUMN "file_id" BIGINT, ADD COLUMN "cover_file_id" BIGINT, ADD COLUMN "answer_file_id" BIGINT;
UPDATE "library_candidates" c SET "grade_id" = g."id" FROM "grades" g WHERE g."level" = c."grade_level";
INSERT INTO "private_files" ("storage_key", "purpose", "filename", "mime_type", "size_bytes", "sha256", "status", "created_at")
  SELECT c."file_key", 'LIBRARY_CANDIDATE', 'de-xuat.' || t."extension", c."file_mime", c."file_size", c."sha256", 'READY', c."created_at"
  FROM "library_candidates" c JOIN "file_types" t ON t."mime_type" = c."file_mime" WHERE c."file_key" IS NOT NULL AND c."file_size" IS NOT NULL;
-- Dung lượng ảnh bìa dự kiến và đáp án trước đây không được lưu: ghi 1 byte để giữ được dòng, ứng dụng đọc tới hết tệp.
INSERT INTO "private_files" ("storage_key", "purpose", "filename", "mime_type", "size_bytes", "status", "created_at")
  SELECT c."cover_key", 'LIBRARY_CANDIDATE', 'de-xuat.jpg', 'image/jpeg', 1, 'READY', c."created_at" FROM "library_candidates" c WHERE c."cover_key" IS NOT NULL;
INSERT INTO "private_files" ("storage_key", "purpose", "filename", "mime_type", "size_bytes", "sha256", "status", "created_at")
  SELECT c."answer_file_key", 'LIBRARY_CANDIDATE', 'de-xuat.pdf', 'application/pdf', 1, c."answer_sha256", 'READY', c."created_at" FROM "library_candidates" c WHERE c."answer_file_key" IS NOT NULL;
UPDATE "library_candidates" c SET "file_id" = f."id" FROM "private_files" f WHERE f."storage_key" = c."file_key";
UPDATE "library_candidates" c SET "cover_file_id" = f."id" FROM "private_files" f WHERE f."storage_key" = c."cover_key";
UPDATE "library_candidates" c SET "answer_file_id" = f."id" FROM "private_files" f WHERE f."storage_key" = c."answer_file_key";
-- Đáp án chính thức của đề xuất đã xử lý: tệp không còn, vẫn nhận biết qua answer_url.
UPDATE "library_candidates" SET "answer_key" = CASE WHEN "answer_file_id" IS NULL THEN 'NONE' ELSE 'OFFICIAL' END::"library_answer_key";
ALTER TABLE "library_candidates" DROP COLUMN "sha256", DROP COLUMN "file_key", DROP COLUMN "file_mime", DROP COLUMN "file_size", DROP COLUMN "cover_key",
  DROP COLUMN "answer_file_key", DROP COLUMN "answer_sha256", DROP COLUMN "grade_level", DROP COLUMN "grade_levels", DROP COLUMN "points";
ALTER TABLE "library_candidates" RENAME CONSTRAINT "library_candidates_age_check" TO "library_candidates_check_1";
ALTER TABLE "library_candidates" ADD CONSTRAINT "library_candidates_check_2" CHECK (("answer_key" = 'OFFICIAL') = ("answer_file_id" IS NOT NULL)),
  ADD CONSTRAINT "library_candidates_check_3" CHECK ("level" = 'FILE' OR "file_id" IS NULL),
  ADD CONSTRAINT "library_candidates_grade_id_fkey" FOREIGN KEY ("grade_id") REFERENCES "grades"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "library_candidates_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "private_files"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "library_candidates_cover_file_id_fkey" FOREIGN KEY ("cover_file_id") REFERENCES "private_files"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "library_candidates_answer_file_id_fkey" FOREIGN KEY ("answer_file_id") REFERENCES "private_files"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE UNIQUE INDEX "library_candidates_file_id_key" ON "library_candidates"("file_id");
CREATE UNIQUE INDEX "library_candidates_cover_file_id_key" ON "library_candidates"("cover_file_id");
CREATE UNIQUE INDEX "library_candidates_answer_file_id_key" ON "library_candidates"("answer_file_id");
CREATE INDEX "library_candidates_subject_id_idx" ON "library_candidates"("subject_id");
CREATE INDEX "library_candidates_grade_id_idx" ON "library_candidates"("grade_id");
CREATE INDEX "library_candidates_reviewed_by_idx" ON "library_candidates"("reviewed_by");
