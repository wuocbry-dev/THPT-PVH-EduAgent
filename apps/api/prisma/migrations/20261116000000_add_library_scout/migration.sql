-- CreateEnum
CREATE TYPE "LibraryOrigin" AS ENUM ('MANUAL', 'AI_SCOUT');

-- CreateEnum
CREATE TYPE "LibrarySourceKind" AS ENUM ('GOVERNMENT', 'OPEN_LICENSE', 'PUBLIC_DOMAIN');

-- CreateEnum
CREATE TYPE "LibraryStoreLevel" AS ENUM ('FILE', 'LINK');

-- CreateEnum
CREATE TYPE "LibraryCandidateType" AS ENUM ('EXAM', 'READING', 'LEARNING', 'GUIDANCE');

-- CreateEnum
CREATE TYPE "LibraryCandidateStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'DISCARDED');

-- CreateEnum
CREATE TYPE "LibraryAnswerKey" AS ENUM ('OFFICIAL', 'NONE');

-- CreateEnum
CREATE TYPE "LibraryHiddenReason" AS ENUM ('DEAD_LINK', 'SOURCE_CHANGED', 'SUPERSEDED', 'REPORTS');

-- CreateEnum
CREATE TYPE "LibraryReportReason" AS ENUM ('WRONG_CONTENT', 'NOT_AGE_APPROPRIATE', 'BROKEN_LINK', 'COPYRIGHT', 'OTHER');

-- AlterEnum
ALTER TYPE "LibraryKind" ADD VALUE 'LINK';

-- AlterTable
ALTER TABLE "library_items" ADD COLUMN     "external_url" VARCHAR(1000),
ADD COLUMN     "guidance_checked_at" TIMESTAMPTZ,
ADD COLUMN     "hidden_at" TIMESTAMPTZ,
ADD COLUMN     "hidden_reason" "LibraryHiddenReason",
ADD COLUMN     "link_fail_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "link_failed_at" TIMESTAMPTZ,
ADD COLUMN     "origin" "LibraryOrigin" NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "scout_source_id" BIGINT,
ADD COLUMN     "scout_type" "LibraryCandidateType",
ADD COLUMN     "source_checked_at" TIMESTAMPTZ,
ADD COLUMN     "source_sha256" CHAR(64),
ADD COLUMN     "source_url" VARCHAR(1000),
ADD COLUMN     "source_page_url" VARCHAR(1000);

-- CreateTable
CREATE TABLE "library_sources" (
    "id" BIGSERIAL NOT NULL,
    "domain" VARCHAR(253) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "kind" "LibrarySourceKind" NOT NULL,
    "max_level" "LibraryStoreLevel" NOT NULL,
    "license" VARCHAR(500) NOT NULL,
    "catalog_urls" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "note" VARCHAR(500),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "library_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_candidates" (
    "id" BIGSERIAL NOT NULL,
    "status" "LibraryCandidateStatus" NOT NULL DEFAULT 'PENDING',
    "level" "LibraryStoreLevel" NOT NULL,
    "source_id" BIGINT NOT NULL,
    "source_url" VARCHAR(1000) NOT NULL,
    "page_url" VARCHAR(1000) NOT NULL,
    "fetched_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sha256" CHAR(64),
    "file_key" VARCHAR(120),
    "file_mime" VARCHAR(80),
    "file_size" INTEGER,
    "pages" INTEGER,
    "scanned" BOOLEAN NOT NULL DEFAULT false,
    "cover_key" VARCHAR(120),
    "title" VARCHAR(200) NOT NULL,
    "author" VARCHAR(200),
    "publisher" VARCHAR(200),
    "publish_year" INTEGER,
    "type" "LibraryCandidateType" NOT NULL,
    "subject_id" BIGINT,
    "grade_level" INTEGER,
    "audience" "LibraryAudience" NOT NULL DEFAULT 'ALL',
    "grade_levels" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "license" VARCHAR(500) NOT NULL,
    "points" JSONB NOT NULL DEFAULT '[]',
    "age_score" INTEGER NOT NULL,
    "age_reason" VARCHAR(300) NOT NULL,
    "exam_name" VARCHAR(200),
    "exam_year" INTEGER,
    "answer_key" "LibraryAnswerKey" NOT NULL DEFAULT 'NONE',
    "answer_url" VARCHAR(1000),
    "answer_file_key" VARCHAR(120),
    "answer_sha256" CHAR(64),
    "dropped_points" INTEGER NOT NULL DEFAULT 0,
    "reject_reason" VARCHAR(500),
    "reviewed_by" BIGINT,
    "reviewed_at" TIMESTAMPTZ,
    "library_item_id" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "library_candidates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "library_reports" (
    "id" BIGSERIAL NOT NULL,
    "item_id" BIGINT,
    "reporter_id" BIGINT NOT NULL,
    "reason" "LibraryReportReason" NOT NULL,
    "note" VARCHAR(300),
    "staff" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "library_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "library_sources_domain_key" ON "library_sources"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "library_candidates_file_key_key" ON "library_candidates"("file_key");

-- CreateIndex
CREATE UNIQUE INDEX "library_candidates_cover_key_key" ON "library_candidates"("cover_key");

-- CreateIndex
CREATE UNIQUE INDEX "library_candidates_answer_file_key_key" ON "library_candidates"("answer_file_key");

-- CreateIndex
CREATE UNIQUE INDEX "library_candidates_library_item_id_key" ON "library_candidates"("library_item_id");

-- CreateIndex
CREATE INDEX "library_candidates_status_created_at_idx" ON "library_candidates"("status", "created_at");

-- CreateIndex
CREATE INDEX "library_candidates_source_id_idx" ON "library_candidates"("source_id");

-- CreateIndex
CREATE INDEX "library_reports_created_at_idx" ON "library_reports"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "library_reports_item_id_reporter_id_key" ON "library_reports"("item_id", "reporter_id");

-- AddForeignKey
ALTER TABLE "library_candidates" ADD CONSTRAINT "library_candidates_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "library_sources"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_candidates" ADD CONSTRAINT "library_candidates_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_candidates" ADD CONSTRAINT "library_candidates_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_candidates" ADD CONSTRAINT "library_candidates_library_item_id_fkey" FOREIGN KEY ("library_item_id") REFERENCES "library_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_reports" ADD CONSTRAINT "library_reports_item_id_fkey" FOREIGN KEY ("item_id") REFERENCES "library_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_reports" ADD CONSTRAINT "library_reports_reporter_id_fkey" FOREIGN KEY ("reporter_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "library_items" ADD CONSTRAINT "library_items_scout_source_id_fkey" FOREIGN KEY ("scout_source_id") REFERENCES "library_sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Bước 44: ràng buộc viết tay.
-- Tài liệu LINK: có external_url (https), không có tệp trong kho. So sánh qua ::text vì giá trị enum 'LINK' vừa thêm
-- trong cùng giao dịch chưa dùng được làm hằng enum.
ALTER TABLE "library_items" DROP CONSTRAINT "library_items_file_check";
ALTER TABLE "library_items"
  ADD CONSTRAINT "library_items_file_check" CHECK ("status" IN ('DRAFT', 'REJECTED') OR "file_key" IS NOT NULL OR "kind"::text = 'LINK'),
  ADD CONSTRAINT "library_items_link_check" CHECK (
    ("kind"::text = 'LINK') = ("external_url" IS NOT NULL)
    AND ("kind"::text <> 'LINK' OR ("file_key" IS NULL AND "pending_key" IS NULL))
  ),
  ADD CONSTRAINT "library_items_external_url_check" CHECK ("external_url" IS NULL OR "external_url" LIKE 'https://%'),
  ADD CONSTRAINT "library_items_link_fail_count_check" CHECK ("link_fail_count" >= 0),
  ADD CONSTRAINT "library_items_hidden_check" CHECK (("hidden_reason" IS NULL) = ("hidden_at" IS NULL));

ALTER TABLE "library_sources"
  ADD CONSTRAINT "library_sources_domain_check" CHECK ("domain" ~ '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$'),
  ADD CONSTRAINT "library_sources_license_check" CHECK (char_length(btrim("license")) >= 5);

-- Đề xuất: mức FILE có tệp + băm, mức LINK không có tệp; đáp án chính thức phải có tệp đáp án; từ chối phải có lý do.
ALTER TABLE "library_candidates"
  ADD CONSTRAINT "library_candidates_level_check" CHECK (
    ("level" = 'FILE' AND "file_key" IS NOT NULL AND "sha256" IS NOT NULL) OR ("level" = 'LINK' AND "file_key" IS NULL)
    OR "status" IN ('APPROVED', 'EXPIRED', 'DISCARDED', 'REJECTED')
  ),
  ADD CONSTRAINT "library_candidates_answer_check" CHECK ("answer_key" = 'NONE' OR ("type" = 'EXAM' AND "answer_sha256" IS NOT NULL)),
  ADD CONSTRAINT "library_candidates_reject_check" CHECK ("status" <> 'REJECTED' OR char_length(btrim(coalesce("reject_reason", ''))) >= 3),
  ADD CONSTRAINT "library_candidates_age_check" CHECK ("age_score" BETWEEN 0 AND 100),
  ADD CONSTRAINT "library_candidates_grade_level_check" CHECK ("grade_level" IS NULL OR "grade_level" BETWEEN 10 AND 12),
  ADD CONSTRAINT "library_candidates_grade_levels_check" CHECK ("grade_levels" <@ ARRAY[10, 11, 12]),
  ADD CONSTRAINT "library_candidates_license_check" CHECK (char_length(btrim("license")) >= 5),
  ADD CONSTRAINT "library_candidates_source_url_check" CHECK ("source_url" LIKE 'https://%' AND "page_url" LIKE 'https://%');

-- Không trùng theo URL nguồn và theo SHA-256 (đề xuất bị bỏ vì sai trích dẫn không chặn lần đề xuất lại).
CREATE UNIQUE INDEX "library_candidates_source_url_key" ON "library_candidates"("source_url") WHERE "status" <> 'DISCARDED';
CREATE UNIQUE INDEX "library_candidates_sha256_key" ON "library_candidates"("sha256") WHERE "sha256" IS NOT NULL AND "status" <> 'DISCARDED';
CREATE INDEX "library_items_source_url_idx" ON "library_items"("source_url") WHERE "source_url" IS NOT NULL;
CREATE INDEX "library_items_source_sha256_idx" ON "library_items"("source_sha256") WHERE "source_sha256" IS NOT NULL;
