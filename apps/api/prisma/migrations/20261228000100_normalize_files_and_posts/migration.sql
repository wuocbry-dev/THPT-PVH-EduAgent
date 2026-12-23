-- Chuẩn hoá nhóm ảnh, tệp và bài viết: địa chỉ và loại tệp suy ra từ khoá object và MIME nên không lưu; ảnh đại diện là khoá ngoại
-- tới media; tệp đính kèm của phiên bản bài là bảng con. Dữ liệu đang có được giữ nguyên.

-- ───────── Loại tệp được nhận ─────────
CREATE TABLE "file_types" (
  "mime_type" VARCHAR(120) NOT NULL,
  "kind" "media_kind" NOT NULL,
  "extension" VARCHAR(10) NOT NULL,
  "max_bytes" BIGINT NOT NULL,
  CONSTRAINT "file_types_pkey" PRIMARY KEY ("mime_type"),
  CONSTRAINT "file_types_check_1" CHECK ("max_bytes" > 0)
);
CREATE UNIQUE INDEX "file_types_extension_key" ON "file_types"("extension");
INSERT INTO file_types (mime_type, kind, extension, max_bytes) VALUES
  ('image/jpeg', 'IMAGE', 'jpg', 10485760),
  ('image/png', 'IMAGE', 'png', 10485760),
  ('image/webp', 'IMAGE', 'webp', 10485760),
  ('image/gif', 'IMAGE', 'gif', 10485760),
  ('video/mp4', 'VIDEO', 'mp4', 104857600),
  ('video/webm', 'VIDEO', 'webm', 104857600),
  ('audio/mpeg', 'AUDIO', 'mp3', 52428800),
  ('application/pdf', 'DOCUMENT', 'pdf', 52428800),
  ('application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'DOCUMENT', 'docx', 20971520),
  ('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'DOCUMENT', 'xlsx', 20971520),
  ('application/vnd.openxmlformats-officedocument.presentationml.presentation', 'DOCUMENT', 'pptx', 20971520);

-- ───────── Bài viết: ảnh đại diện (làm trước khi bỏ media.url) ─────────
ALTER TABLE "posts" ADD COLUMN "thumbnail_media_id" BIGINT;
UPDATE "posts" p SET "thumbnail_media_id" = m."id" FROM "media" m
  WHERE p."thumbnail_url" IS NOT NULL AND (m."url" = p."thumbnail_url" OR p."thumbnail_url" LIKE '%/' || m."storage_key");
ALTER TABLE "posts" DROP COLUMN "thumbnail_url";
ALTER TABLE "posts" ADD CONSTRAINT "posts_thumbnail_media_id_fkey" FOREIGN KEY ("thumbnail_media_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE CASCADE;
UPDATE "posts" SET "reject_reason" = NULL WHERE "status" <> 'REJECTED' AND "reject_reason" IS NOT NULL;
UPDATE "posts" SET "reject_reason" = 'Không ghi lý do' WHERE "status" = 'REJECTED' AND "reject_reason" IS NULL;
UPDATE "posts" SET "publish_at" = now() WHERE "status" = 'SCHEDULED' AND "publish_at" IS NULL;
ALTER TABLE "posts" ADD CONSTRAINT "posts_check_1" CHECK ("view_count" >= 0),
  ADD CONSTRAINT "posts_check_2" CHECK (("status" = 'SCHEDULED') <= ("publish_at" IS NOT NULL)),
  ADD CONSTRAINT "posts_check_3" CHECK (("status" = 'REJECTED') = ("reject_reason" IS NOT NULL));
CREATE INDEX "posts_category_id_idx" ON "posts"("category_id");
CREATE INDEX "posts_author_id_idx" ON "posts"("author_id");
CREATE INDEX "posts_reviewer_id_idx" ON "posts"("reviewer_id");
CREATE INDEX "posts_thumbnail_media_id_idx" ON "posts"("thumbnail_media_id");

-- ───────── Phiên bản bài ─────────
DROP TRIGGER "post_revisions_no_update" ON "post_revisions";
DROP FUNCTION post_revisions_immutable();
ALTER TABLE "post_revisions" ADD COLUMN "thumbnail_media_id" BIGINT;
UPDATE "post_revisions" r SET "thumbnail_media_id" = m."id" FROM "media" m
  WHERE r."thumbnail_url" IS NOT NULL AND (m."url" = r."thumbnail_url" OR r."thumbnail_url" LIKE '%/' || m."storage_key");
CREATE TABLE "post_revision_attachments" (
  "revision_id" BIGINT NOT NULL,
  "media_id" BIGINT NOT NULL,
  "display_name" VARCHAR(150) NOT NULL,
  "sort_order" SMALLINT NOT NULL DEFAULT 0,
  CONSTRAINT "post_revision_attachments_pkey" PRIMARY KEY ("revision_id", "media_id"),
  CONSTRAINT "post_revision_attachments_revision_id_fkey" FOREIGN KEY ("revision_id") REFERENCES "post_revisions"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "post_revision_attachments_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "post_revision_attachments_media_id_idx" ON "post_revision_attachments"("media_id");
INSERT INTO "post_revision_attachments" ("revision_id", "media_id", "display_name", "sort_order")
  SELECT r."id", m."id", left(coalesce(nullif(a.item->>'name', ''), 'Tệp đính kèm'), 150), (a.ord - 1)::smallint
  FROM "post_revisions" r
  CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(r."attachments") = 'array' THEN r."attachments" ELSE '[]'::jsonb END) WITH ORDINALITY AS a(item, ord)
  JOIN "media" m ON m."id"::text = a.item->>'mediaId'
  ON CONFLICT DO NOTHING;
ALTER TABLE "post_revisions" DROP COLUMN "thumbnail_url", DROP COLUMN "attachments";
ALTER TABLE "post_revisions" ADD CONSTRAINT "post_revisions_thumbnail_media_id_fkey" FOREIGN KEY ("thumbnail_media_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "post_revisions_thumbnail_media_id_idx" ON "post_revisions"("thumbnail_media_id");
CREATE INDEX "post_revisions_editor_id_idx" ON "post_revisions"("editor_id");

DROP TRIGGER "announcement_revisions_no_update" ON "announcement_revisions";
DROP FUNCTION announcement_revisions_immutable();
CREATE TRIGGER post_revisions_append_only BEFORE UPDATE OR DELETE ON post_revisions FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER post_revision_attachments_append_only BEFORE UPDATE OR DELETE ON post_revision_attachments FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER announcement_revisions_append_only BEFORE UPDATE OR DELETE ON announcement_revisions FOR EACH ROW EXECUTE FUNCTION trg_append_only();

-- ───────── Ảnh, video, tệp công khai ─────────
DROP INDEX "media_status_created_at_idx";
ALTER TABLE "media" DROP CONSTRAINT "media_width_positive", DROP CONSTRAINT "media_height_positive";
ALTER TABLE "media" DROP COLUMN "url", DROP COLUMN "kind";
ALTER TABLE "media" ALTER COLUMN "mime_type" TYPE VARCHAR(120);
ALTER TABLE "media" RENAME COLUMN "size" TO "size_bytes";
ALTER TABLE "media" ALTER COLUMN "size_bytes" TYPE BIGINT;
UPDATE "media" SET "width" = NULL, "height" = NULL WHERE ("width" IS NULL) <> ("height" IS NULL);
ALTER TABLE "media" ADD CONSTRAINT "media_check_1" CHECK ("size_bytes" > 0),
  ADD CONSTRAINT "media_check_2" CHECK (("width" IS NULL) = ("height" IS NULL)),
  ADD CONSTRAINT "media_check_3" CHECK ("width" IS NULL OR ("width" > 0 AND "height" > 0)),
  ADD CONSTRAINT "media_mime_type_fkey" FOREIGN KEY ("mime_type") REFERENCES "file_types"("mime_type") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "media_uploaded_by_idx" ON "media"("uploaded_by");
CREATE INDEX "media_post_id_idx" ON "media"("post_id");
CREATE INDEX "media_mime_type_idx" ON "media"("mime_type");

-- ───────── Tệp riêng tư ─────────
CREATE TYPE "file_purpose" AS ENUM ('TASK_SUBMISSION', 'ANNOUNCEMENT', 'AGENT_SOURCE', 'LIBRARY', 'LIBRARY_CANDIDATE');
DROP INDEX "private_files_owner_id_status_idx";
DROP INDEX "private_files_status_created_at_idx";
ALTER TABLE "private_files" ALTER COLUMN "purpose" TYPE "file_purpose" USING "purpose"::"file_purpose";
ALTER TABLE "private_files" ALTER COLUMN "storage_key" TYPE VARCHAR(120), ALTER COLUMN "owner_id" DROP NOT NULL;
ALTER TABLE "private_files" RENAME COLUMN "size" TO "size_bytes";
ALTER TABLE "private_files" ALTER COLUMN "size_bytes" TYPE BIGINT;
ALTER TABLE "private_files" ADD COLUMN "sha256" CHAR(64);
ALTER TABLE "private_files" DROP CONSTRAINT "private_files_owner_id_fkey";
ALTER TABLE "private_files" ADD CONSTRAINT "private_files_owner_id_fkey" FOREIGN KEY ("owner_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT "private_files_mime_type_fkey" FOREIGN KEY ("mime_type") REFERENCES "file_types"("mime_type") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "private_files_check_1" CHECK ("size_bytes" > 0);
CREATE INDEX "private_files_owner_id_idx" ON "private_files"("owner_id");
CREATE INDEX "private_files_mime_type_idx" ON "private_files"("mime_type");
