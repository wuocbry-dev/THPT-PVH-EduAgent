-- CreateEnum
CREATE TYPE "SocialChannel" AS ENUM ('FACEBOOK', 'ZALO');

-- CreateEnum
CREATE TYPE "SocialAccountStatus" AS ENUM ('ACTIVE', 'NEEDS_RECONNECT');

-- CreateEnum
CREATE TYPE "SocialSourceKind" AS ENUM ('POST', 'EVENT', 'FREE');

-- CreateEnum
CREATE TYPE "SocialTargetMode" AS ENUM ('API', 'MANUAL');

-- CreateEnum
CREATE TYPE "SocialStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'PUBLISHING', 'PUBLISHED', 'REMINDED', 'FAILED', 'SKIPPED', 'CANCELLED', 'REMOVED');

-- CreateTable
CREATE TABLE "social_accounts" (
    "id" BIGSERIAL NOT NULL,
    "channel" "SocialChannel" NOT NULL,
    "external_id" VARCHAR(64) NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "token_enc" BYTEA NOT NULL,
    "status" "SocialAccountStatus" NOT NULL DEFAULT 'ACTIVE',
    "connected_by" BIGINT NOT NULL,
    "connected_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "checked_at" TIMESTAMPTZ,
    "last_error" VARCHAR(500),

    CONSTRAINT "social_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_posts" (
    "id" BIGSERIAL NOT NULL,
    "source_kind" "SocialSourceKind" NOT NULL,
    "post_id" BIGINT,
    "event_id" BIGINT,
    "template" VARCHAR(20) NOT NULL,
    "card_fields" JSONB NOT NULL DEFAULT '{}',
    "card_media_id" BIGINT,
    "publish_at" TIMESTAMPTZ,
    "status" "SocialStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,
    "scheduled_by" BIGINT,
    "scheduled_at" TIMESTAMPTZ,
    "cancelled_at" TIMESTAMPTZ,
    "cancel_reason" VARCHAR(300),

    CONSTRAINT "social_posts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_post_media" (
    "id" BIGSERIAL NOT NULL,
    "social_post_id" BIGINT NOT NULL,
    "media_id" BIGINT NOT NULL,
    "position" INTEGER NOT NULL,

    CONSTRAINT "social_post_media_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "social_post_targets" (
    "id" BIGSERIAL NOT NULL,
    "social_post_id" BIGINT NOT NULL,
    "channel" "SocialChannel" NOT NULL,
    "mode" "SocialTargetMode" NOT NULL,
    "title" VARCHAR(150),
    "text" TEXT NOT NULL,
    "status" "SocialStatus" NOT NULL DEFAULT 'DRAFT',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "external_id" VARCHAR(100),
    "external_url" VARCHAR(300),
    "published_at" TIMESTAMPTZ,
    "done_by" BIGINT,
    "last_error" VARCHAR(500),
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "social_post_targets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "social_accounts_channel_key" ON "social_accounts"("channel");

-- CreateIndex
CREATE INDEX "social_posts_status_publish_at_idx" ON "social_posts"("status", "publish_at");

-- CreateIndex
CREATE INDEX "social_posts_post_id_idx" ON "social_posts"("post_id");

-- CreateIndex
CREATE UNIQUE INDEX "social_post_media_social_post_id_position_key" ON "social_post_media"("social_post_id", "position");

-- CreateIndex
CREATE INDEX "social_post_targets_status_idx" ON "social_post_targets"("status");

-- CreateIndex
CREATE UNIQUE INDEX "social_post_targets_social_post_id_channel_key" ON "social_post_targets"("social_post_id", "channel");

-- AddForeignKey
ALTER TABLE "social_accounts" ADD CONSTRAINT "social_accounts_connected_by_fkey" FOREIGN KEY ("connected_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_post_id_fkey" FOREIGN KEY ("post_id") REFERENCES "posts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_event_id_fkey" FOREIGN KEY ("event_id") REFERENCES "events"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_card_media_id_fkey" FOREIGN KEY ("card_media_id") REFERENCES "media"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_scheduled_by_fkey" FOREIGN KEY ("scheduled_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_post_media" ADD CONSTRAINT "social_post_media_social_post_id_fkey" FOREIGN KEY ("social_post_id") REFERENCES "social_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_post_media" ADD CONSTRAINT "social_post_media_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_post_targets" ADD CONSTRAINT "social_post_targets_social_post_id_fkey" FOREIGN KEY ("social_post_id") REFERENCES "social_posts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "social_post_targets" ADD CONSTRAINT "social_post_targets_done_by_fkey" FOREIGN KEY ("done_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Bước 54: ràng buộc nghiệp vụ.
-- Nguồn khớp loại: post_id chỉ với POST, event_id chỉ với EVENT (khoá ngoại ON DELETE SET NULL nên cho phép rỗng sau khi xoá nguồn).
ALTER TABLE "social_posts" ADD CONSTRAINT "social_posts_source" CHECK (
  ("source_kind" = 'POST' OR "post_id" IS NULL) AND ("source_kind" = 'EVENT' OR "event_id" IS NULL)
);
-- Một bài web chỉ có một bài mạng xã hội đang hẹn đăng.
CREATE UNIQUE INDEX "social_posts_one_scheduled" ON "social_posts" ("post_id") WHERE "status" = 'SCHEDULED' AND "post_id" IS NOT NULL;
ALTER TABLE "social_post_media" ADD CONSTRAINT "social_post_media_position" CHECK ("position" BETWEEN 1 AND 3);
ALTER TABLE "social_post_targets" ADD CONSTRAINT "social_post_targets_attempts" CHECK ("attempts" >= 0);
-- Kênh Facebook đăng qua API, Zalo (bước này) bán tự động.
ALTER TABLE "social_post_targets" ADD CONSTRAINT "social_post_targets_zalo_title" CHECK ("channel" <> 'ZALO' OR "title" IS NOT NULL);
