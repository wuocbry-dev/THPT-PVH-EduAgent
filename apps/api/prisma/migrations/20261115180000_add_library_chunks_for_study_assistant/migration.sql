-- Bước 41: chỉ mục chữ của tài liệu PDF trong Thư viện số cho Trợ lý học tập của học sinh và nháp câu hỏi trắc nghiệm.

-- CreateEnum
CREATE TYPE "LibraryIndexStatus" AS ENUM ('NONE', 'PENDING', 'READY', 'SCANNED', 'FAILED');

-- AlterTable
ALTER TABLE "library_items" ADD COLUMN     "index_pages" INTEGER,
ADD COLUMN     "index_status" "LibraryIndexStatus" NOT NULL DEFAULT 'NONE',
ADD COLUMN     "indexed_at" TIMESTAMPTZ;

-- CreateTable
CREATE TABLE "library_item_chunks" (
    "id" BIGSERIAL NOT NULL,
    "library_item_id" BIGINT NOT NULL,
    "seq" INTEGER NOT NULL,
    "page" INTEGER,
    "overlap_chars" INTEGER NOT NULL DEFAULT 0,
    "text" TEXT NOT NULL,
    "search_text" TEXT NOT NULL,

    CONSTRAINT "library_item_chunks_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "library_item_chunks_page_check" CHECK ("page" IS NULL OR "page" >= 1),
    CONSTRAINT "library_item_chunks_seq_check" CHECK ("seq" >= 0),
    CONSTRAINT "library_item_chunks_overlap_check" CHECK ("overlap_chars" >= 0 AND "overlap_chars" < char_length("text")),
    CONSTRAINT "library_item_chunks_text_check" CHECK (char_length("text") BETWEEN 1 AND 4000)
);

-- CreateIndex
CREATE INDEX "library_item_chunks_library_item_id_page_idx" ON "library_item_chunks"("library_item_id", "page");

-- CreateIndex (tìm không dấu, như library_items.search_text)
CREATE INDEX "library_item_chunks_search_text_trgm_idx" ON "library_item_chunks" USING GIN ("search_text" gin_trgm_ops);

-- CreateIndex
CREATE UNIQUE INDEX "library_item_chunks_library_item_id_seq_key" ON "library_item_chunks"("library_item_id", "seq");

-- AddForeignKey (chỉ mục là dữ liệu dẫn xuất: xoá tài liệu thì xoá theo)
ALTER TABLE "library_item_chunks" ADD CONSTRAINT "library_item_chunks_library_item_id_fkey" FOREIGN KEY ("library_item_id") REFERENCES "library_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
