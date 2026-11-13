-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "revised_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "post_revisions" (
    "id" BIGSERIAL NOT NULL,
    "post_id" BIGINT NOT NULL,
    "version" INTEGER NOT NULL,
    "title" VARCHAR(255) NOT NULL,
    "summary" VARCHAR(500),
    "content" TEXT NOT NULL,
    "thumbnail_url" VARCHAR(500),
    "thumbnail_caption" VARCHAR(300),
    "attachments" JSONB NOT NULL,
    "editor_id" BIGINT NOT NULL,
    "note" VARCHAR(300),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "post_revisions_post_id_version_key" ON "post_revisions"("post_id", "version");

-- AddForeignKey
ALTER TABLE "post_revisions" ADD CONSTRAINT "post_revisions_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_revisions" ADD CONSTRAINT "post_revisions_editor_id_fkey" FOREIGN KEY ("editor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Phiên bản chỉ thêm: không sửa được. Xoá chỉ xảy ra theo bài khi bài bị xoá vĩnh viễn (ON DELETE CASCADE).
CREATE FUNCTION post_revisions_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'post_revisions chỉ được thêm, không được sửa';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER post_revisions_no_update BEFORE UPDATE ON "post_revisions"
  FOR EACH ROW EXECUTE FUNCTION post_revisions_immutable();

-- Bài có sẵn: bản 1 là nội dung hiện tại (để so sánh, khôi phục về sau).
INSERT INTO "post_revisions" ("post_id", "version", "title", "summary", "content", "thumbnail_url", "thumbnail_caption", "attachments", "editor_id", "note", "created_at")
SELECT p."id", 1, p."title", p."summary", p."content", p."thumbnail_url", p."thumbnail_caption",
  COALESCE((SELECT json_agg(json_build_object('mediaId', a."media_id"::text, 'name', a."display_name") ORDER BY a."sort_order")
            FROM "post_attachments" a WHERE a."post_id" = p."id"), '[]')::jsonb,
  p."author_id", 'Nội dung lúc bật phiên bản', p."created_at"
FROM "posts" p;
