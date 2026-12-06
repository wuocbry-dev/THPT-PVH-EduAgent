-- CreateEnum
CREATE TYPE "ReportPeriodKind" AS ENUM ('MID', 'TERM');

-- CreateEnum
CREATE TYPE "ReportRelation" AS ENUM ('FATHER', 'MOTHER', 'GUARDIAN', 'STUDENT');

-- CreateTable
CREATE TABLE "report_periods" (
    "id" BIGSERIAL NOT NULL,
    "school_year_id" BIGINT NOT NULL,
    "semester_id" BIGINT NOT NULL,
    "name" VARCHAR(60) NOT NULL,
    "kind" "ReportPeriodKind" NOT NULL,
    "from_date" DATE NOT NULL,
    "to_date" DATE NOT NULL,
    "send_deadline" TIMESTAMPTZ,
    "note" VARCHAR(500),
    "created_by" BIGINT NOT NULL,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_periods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_entries" (
    "id" BIGSERIAL NOT NULL,
    "period_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "absences_excused" INTEGER NOT NULL DEFAULT 0,
    "absences_unexcused" INTEGER NOT NULL DEFAULT 0,
    "conduct_level" "ResultLevel",
    "comment" VARCHAR(500),
    "updated_by" BIGINT NOT NULL,
    "updated_at" TIMESTAMPTZ NOT NULL,

    CONSTRAINT "report_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_cards" (
    "id" BIGSERIAL NOT NULL,
    "period_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "class_id" BIGINT NOT NULL,
    "version" INTEGER NOT NULL,
    "data" JSONB NOT NULL,
    "data_hash" VARCHAR(64) NOT NULL,
    "sent_by" BIGINT NOT NULL,
    "sent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_cards_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_acks" (
    "id" BIGSERIAL NOT NULL,
    "card_id" BIGINT NOT NULL,
    "student_id" BIGINT NOT NULL,
    "relation" "ReportRelation" NOT NULL,
    "comment" VARCHAR(300),
    "acked_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "acked_by" BIGINT NOT NULL,

    CONSTRAINT "report_acks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "report_periods_school_year_id_idx" ON "report_periods"("school_year_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_periods_semester_id_name_key" ON "report_periods"("semester_id", "name");

-- CreateIndex
CREATE INDEX "report_entries_class_id_idx" ON "report_entries"("class_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_entries_period_id_student_id_key" ON "report_entries"("period_id", "student_id");

-- CreateIndex
CREATE INDEX "report_cards_class_id_period_id_idx" ON "report_cards"("class_id", "period_id");

-- CreateIndex
CREATE UNIQUE INDEX "report_cards_period_id_student_id_version_key" ON "report_cards"("period_id", "student_id", "version");

-- CreateIndex
CREATE UNIQUE INDEX "report_acks_card_id_key" ON "report_acks"("card_id");

-- CreateIndex
CREATE INDEX "report_acks_student_id_idx" ON "report_acks"("student_id");

-- AddForeignKey
ALTER TABLE "report_periods" ADD CONSTRAINT "report_periods_school_year_id_fkey" FOREIGN KEY ("school_year_id") REFERENCES "school_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_periods" ADD CONSTRAINT "report_periods_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_periods" ADD CONSTRAINT "report_periods_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_entries" ADD CONSTRAINT "report_entries_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "report_periods"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_entries" ADD CONSTRAINT "report_entries_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_entries" ADD CONSTRAINT "report_entries_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_entries" ADD CONSTRAINT "report_entries_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "report_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_sent_by_fkey" FOREIGN KEY ("sent_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_acks" ADD CONSTRAINT "report_acks_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "report_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_acks" ADD CONSTRAINT "report_acks_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_acks" ADD CONSTRAINT "report_acks_acked_by_fkey" FOREIGN KEY ("acked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Bước 53: ràng buộc nghiệp vụ.
ALTER TABLE "report_periods" ADD CONSTRAINT "report_periods_dates" CHECK ("from_date" <= "to_date");
-- Mỗi học kỳ tối đa một đợt cuối kỳ.
CREATE UNIQUE INDEX "report_periods_one_term" ON "report_periods" ("semester_id") WHERE "kind" = 'TERM';
ALTER TABLE "report_entries" ADD CONSTRAINT "report_entries_absences" CHECK (
  "absences_excused" BETWEEN 0 AND 200 AND "absences_unexcused" BETWEEN 0 AND 200
);
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_version" CHECK ("version" >= 1);

-- Phiếu và xác nhận chỉ được thêm: chặn sửa/xoá. Dọn dữ liệu kiểm thử bật rõ ràng trong transaction:
--   SET LOCAL pvh.allow_report_card_purge = 'on'
CREATE FUNCTION report_card_immutable() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' AND current_setting('pvh.allow_report_card_purge', true) = 'on' THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Phiếu liên lạc đã gửi và xác nhận không được sửa hoặc xoá' USING ERRCODE = 'insufficient_privilege';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER report_cards_no_update BEFORE UPDATE OR DELETE ON "report_cards"
  FOR EACH ROW EXECUTE FUNCTION report_card_immutable();
CREATE TRIGGER report_cards_no_truncate BEFORE TRUNCATE ON "report_cards"
  FOR EACH STATEMENT EXECUTE FUNCTION report_card_immutable();
CREATE TRIGGER report_acks_no_update BEFORE UPDATE OR DELETE ON "report_acks"
  FOR EACH ROW EXECUTE FUNCTION report_card_immutable();
CREATE TRIGGER report_acks_no_truncate BEFORE TRUNCATE ON "report_acks"
  FOR EACH STATEMENT EXECUTE FUNCTION report_card_immutable();
