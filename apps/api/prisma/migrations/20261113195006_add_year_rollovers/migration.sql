-- AlterTable
ALTER TABLE "subjects" ADD COLUMN     "is_elective" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "adjustment_reopens" (
    "id" BIGSERIAL NOT NULL,
    "class_id" BIGINT NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "until" TIMESTAMPTZ NOT NULL,
    "opened_by" BIGINT NOT NULL,
    "opened_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "adjustment_reopens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "year_rollovers" (
    "id" BIGSERIAL NOT NULL,
    "from_year_id" BIGINT NOT NULL,
    "to_year_id" BIGINT,
    "to_year_name" VARCHAR(20) NOT NULL,
    "performed_by" BIGINT,
    "performed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "undone_at" TIMESTAMPTZ,
    "undone_by" BIGINT,
    "skips" JSONB NOT NULL,
    "summary" JSONB NOT NULL,
    "created" JSONB NOT NULL,

    CONSTRAINT "year_rollovers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "adjustment_reopens_class_id_idx" ON "adjustment_reopens"("class_id");

-- CreateIndex
CREATE INDEX "year_rollovers_from_year_id_idx" ON "year_rollovers"("from_year_id");

-- AddForeignKey
ALTER TABLE "adjustment_reopens" ADD CONSTRAINT "adjustment_reopens_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "adjustment_reopens" ADD CONSTRAINT "adjustment_reopens_opened_by_fkey" FOREIGN KEY ("opened_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "year_rollovers" ADD CONSTRAINT "year_rollovers_from_year_id_fkey" FOREIGN KEY ("from_year_id") REFERENCES "school_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "year_rollovers" ADD CONSTRAINT "year_rollovers_to_year_id_fkey" FOREIGN KEY ("to_year_id") REFERENCES "school_years"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "year_rollovers" ADD CONSTRAINT "year_rollovers_performed_by_fkey" FOREIGN KEY ("performed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Mỗi năm đi chỉ có một lần chuyển chưa hoàn tác (chống bấm "Chuyển năm học" hai lần).
CREATE UNIQUE INDEX "year_rollovers_active_unique" ON "year_rollovers"("from_year_id") WHERE "undone_at" IS NULL;

-- Hạn mở lại điều chỉnh điểm năm cũ phải sau lúc mở.
ALTER TABLE "adjustment_reopens" ADD CONSTRAINT "adjustment_reopens_until_after_open" CHECK ("until" > "opened_at");
