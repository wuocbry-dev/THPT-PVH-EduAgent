-- AlterEnum
ALTER TYPE "MediaKind" ADD VALUE 'DOCUMENT';

-- AlterTable
ALTER TABLE "posts" ADD COLUMN     "thumbnail_caption" VARCHAR(300);

-- CreateTable
CREATE TABLE "post_attachments" (
    "id" BIGSERIAL NOT NULL,
    "post_id" BIGINT NOT NULL,
    "media_id" BIGINT NOT NULL,
    "display_name" VARCHAR(150) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "post_attachments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "post_attachments_media_id_idx" ON "post_attachments"("media_id");

-- CreateIndex
CREATE UNIQUE INDEX "post_attachments_post_id_media_id_key" ON "post_attachments"("post_id", "media_id");

-- AddForeignKey
ALTER TABLE "post_attachments" ADD CONSTRAINT "post_attachments_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "post_attachments" ADD CONSTRAINT "post_attachments_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE ON UPDATE CASCADE;
