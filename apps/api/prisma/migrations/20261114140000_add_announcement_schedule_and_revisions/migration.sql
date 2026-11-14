-- AlterTable
ALTER TABLE "announcements" ADD COLUMN     "cancelled_at" TIMESTAMPTZ,
ADD COLUMN     "edited_at" TIMESTAMPTZ,
ADD COLUMN     "publish_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
ADD COLUMN     "published_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "announcement_revisions" (
    "id" BIGSERIAL NOT NULL,
    "announcement_id" BIGINT NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "content" TEXT NOT NULL,
    "edited_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcement_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "announcement_attachments" (
    "announcement_id" BIGINT NOT NULL,
    "file_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "announcement_attachments_pkey" PRIMARY KEY ("announcement_id","file_id")
);

-- CreateIndex
CREATE INDEX "announcement_revisions_announcement_id_created_at_idx" ON "announcement_revisions"("announcement_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "announcement_attachments_file_id_key" ON "announcement_attachments"("file_id");

-- CreateIndex
CREATE INDEX "announcements_publish_at_idx" ON "announcements"("publish_at");

-- AddForeignKey
ALTER TABLE "announcement_revisions" ADD CONSTRAINT "announcement_revisions_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_revisions" ADD CONSTRAINT "announcement_revisions_edited_by_fkey" FOREIGN KEY ("edited_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_attachments" ADD CONSTRAINT "announcement_attachments_announcement_id_fkey" FOREIGN KEY ("announcement_id") REFERENCES "announcements"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "announcement_attachments" ADD CONSTRAINT "announcement_attachments_file_id_fkey" FOREIGN KEY ("file_id") REFERENCES "private_files"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Thông báo có sẵn: đã gửi đúng lúc tạo.
UPDATE "announcements" SET "publish_at" = "created_at", "published_at" = "created_at";

-- Lịch sử sửa chỉ được thêm (xoá theo thông báo khi thông báo bị xoá).
CREATE FUNCTION announcement_revisions_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'announcement_revisions chỉ được thêm, không được sửa';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER announcement_revisions_no_update BEFORE UPDATE ON "announcement_revisions"
  FOR EACH ROW EXECUTE FUNCTION announcement_revisions_immutable();
