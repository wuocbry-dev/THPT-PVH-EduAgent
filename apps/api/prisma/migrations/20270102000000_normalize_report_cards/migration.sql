-- Phiếu liên lạc theo dạng chuẩn 3:
--  - report_cards: một phiếu cho mỗi học sinh trong một đợt, giữ phần GVCN nhập (thay report_entries).
--  - report_card_versions, _subjects, _regular_scores: nội dung từng lần gửi thành cột (thay JSON + mã băm).
--  - report_acks: xác nhận theo phiên bản; bỏ student_id (suy ra từ phiếu). report_periods: bỏ school_year_id (suy ra từ học kỳ).
--  - Dữ liệu cũ được chuyển sang, không mất phiếu nào.

CREATE TEMP TABLE old_entries AS SELECT * FROM "report_entries";
CREATE TEMP TABLE old_cards AS SELECT *, dense_rank() OVER (PARTITION BY "period_id", "student_id" ORDER BY "version")::smallint AS new_version FROM "report_cards";
CREATE TEMP TABLE old_acks AS SELECT * FROM "report_acks";
DROP TABLE "report_acks", "report_cards", "report_entries";

DROP INDEX "report_periods_school_year_id_idx";
ALTER TABLE "report_periods" DROP CONSTRAINT "report_periods_school_year_id_fkey", DROP COLUMN "school_year_id";
ALTER TABLE "report_periods" RENAME CONSTRAINT "report_periods_dates" TO "report_periods_check_1";
CREATE INDEX "report_periods_created_by_idx" ON "report_periods"("created_by");

CREATE TABLE "report_cards" (
  "id" BIGSERIAL NOT NULL,
  "period_id" BIGINT NOT NULL,
  "student_id" BIGINT NOT NULL,
  "class_id" BIGINT NOT NULL,
  "absences_excused" SMALLINT NOT NULL DEFAULT 0,
  "absences_unexcused" SMALLINT NOT NULL DEFAULT 0,
  "conduct_level" "result_level",
  "comment" VARCHAR(500),
  "updated_by" BIGINT NOT NULL,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "report_cards_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "report_cards_check_1" CHECK ("absences_excused" >= 0),
  CONSTRAINT "report_cards_check_2" CHECK ("absences_unexcused" >= 0)
);
CREATE TABLE "report_card_versions" (
  "card_id" BIGINT NOT NULL,
  "version" SMALLINT NOT NULL,
  "learning_level" "result_level",
  "conduct_level" "result_level",
  "absences_excused" SMALLINT NOT NULL,
  "absences_unexcused" SMALLINT NOT NULL,
  "comment" VARCHAR(500),
  "sent_by" BIGINT NOT NULL,
  "sent_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "report_card_versions_pkey" PRIMARY KEY ("card_id", "version"),
  CONSTRAINT "report_card_versions_check_1" CHECK ("version" >= 1)
);
CREATE TABLE "report_card_subjects" (
  "card_id" BIGINT NOT NULL,
  "version" SMALLINT NOT NULL,
  "subject_id" BIGINT NOT NULL,
  "mid_value" DECIMAL(4,2),
  "final_value" DECIMAL(4,2),
  "average" DECIMAL(4,2),
  "verdict" "score_verdict",
  CONSTRAINT "report_card_subjects_pkey" PRIMARY KEY ("card_id", "version", "subject_id")
);
CREATE TABLE "report_card_regular_scores" (
  "card_id" BIGINT NOT NULL,
  "version" SMALLINT NOT NULL,
  "subject_id" BIGINT NOT NULL,
  "seq" SMALLINT NOT NULL,
  "value" DECIMAL(4,2),
  "verdict" "score_verdict",
  CONSTRAINT "report_card_regular_scores_pkey" PRIMARY KEY ("card_id", "version", "subject_id", "seq"),
  CONSTRAINT "report_card_regular_scores_check_1" CHECK (("value" IS NULL) <> ("verdict" IS NULL))
);
CREATE TABLE "report_acks" (
  "card_id" BIGINT NOT NULL,
  "version" SMALLINT NOT NULL,
  "relation" "report_relation" NOT NULL,
  "comment" VARCHAR(300),
  "acked_by" BIGINT NOT NULL,
  "acked_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "report_acks_pkey" PRIMARY KEY ("card_id", "version")
);

CREATE UNIQUE INDEX "report_cards_period_id_student_id_key" ON "report_cards"("period_id", "student_id");
INSERT INTO "report_cards" ("period_id", "student_id", "class_id", "absences_excused", "absences_unexcused", "conduct_level", "comment", "updated_by", "updated_at")
SELECT "period_id", "student_id", "class_id", "absences_excused", "absences_unexcused", "conduct_level", "comment", "updated_by", "updated_at" FROM old_entries ORDER BY "id";
INSERT INTO "report_cards" ("period_id", "student_id", "class_id", "updated_by", "updated_at")
SELECT DISTINCT ON ("period_id", "student_id") "period_id", "student_id", "class_id", "sent_by", "sent_at" FROM old_cards ORDER BY "period_id", "student_id", "version" DESC
ON CONFLICT ("period_id", "student_id") DO NOTHING;

INSERT INTO "report_card_versions" ("card_id", "version", "learning_level", "conduct_level", "absences_excused", "absences_unexcused", "comment", "sent_by", "sent_at")
SELECT c."id", o.new_version, (o."data" ->> 'learning')::"result_level", (o."data" ->> 'conduct')::"result_level",
       coalesce((o."data" #>> '{absences,excused}')::smallint, 0), coalesce((o."data" #>> '{absences,unexcused}')::smallint, 0),
       o."data" ->> 'comment', o."sent_by", o."sent_at"
FROM old_cards o JOIN "report_cards" c ON c."period_id" = o."period_id" AND c."student_id" = o."student_id";

-- Ô điểm cũ là chữ: "7,5" → số; "Đ"/"CĐ" → 1/0 ở cột giữa kỳ, cuối kỳ, PASS/FAIL ở điểm thường xuyên; "Vắng", "Miễn" không phải điểm.
CREATE FUNCTION pg_temp.last_cell(cells jsonb) RETURNS numeric LANGUAGE sql AS $$
  SELECT CASE WHEN t = 'Đ' THEN 1 WHEN t = 'CĐ' THEN 0 ELSE replace(t, ',', '.')::numeric END
  FROM (SELECT e ->> 'text' AS t, n FROM jsonb_array_elements(coalesce(cells, '[]')) WITH ORDINALITY AS x(e, n)) c
  WHERE t IN ('Đ', 'CĐ') OR t ~ '^[0-9]+(,[0-9]+)?$' ORDER BY n DESC LIMIT 1
$$;
INSERT INTO "report_card_subjects" ("card_id", "version", "subject_id", "mid_value", "final_value", "average", "verdict")
SELECT c."id", o.new_version, (s ->> 'subjectId')::bigint, pg_temp.last_cell(s -> 'gk'), pg_temp.last_cell(s -> 'ck'), (s ->> 'average')::numeric, (s ->> 'verdict')::"score_verdict"
FROM old_cards o JOIN "report_cards" c ON c."period_id" = o."period_id" AND c."student_id" = o."student_id", jsonb_array_elements(o."data" -> 'subjects') s
WHERE EXISTS (SELECT 1 FROM "subjects" x WHERE x."id" = (s ->> 'subjectId')::bigint);
INSERT INTO "report_card_regular_scores" ("card_id", "version", "subject_id", "seq", "value", "verdict")
SELECT c."id", o.new_version, (s ->> 'subjectId')::bigint, row_number() OVER (PARTITION BY c."id", o.new_version, s ->> 'subjectId' ORDER BY t.n),
       CASE WHEN t.e ->> 'text' NOT IN ('Đ', 'CĐ') THEN replace(t.e ->> 'text', ',', '.')::numeric END,
       (CASE t.e ->> 'text' WHEN 'Đ' THEN 'PASS' WHEN 'CĐ' THEN 'FAIL' END)::"score_verdict"
FROM old_cards o JOIN "report_cards" c ON c."period_id" = o."period_id" AND c."student_id" = o."student_id",
     jsonb_array_elements(o."data" -> 'subjects') s, jsonb_array_elements(coalesce(s -> 'tx', '[]')) WITH ORDINALITY AS t(e, n)
WHERE (t.e ->> 'text' IN ('Đ', 'CĐ') OR t.e ->> 'text' ~ '^[0-9]+(,[0-9]+)?$') AND EXISTS (SELECT 1 FROM "subjects" x WHERE x."id" = (s ->> 'subjectId')::bigint);
INSERT INTO "report_acks" ("card_id", "version", "relation", "comment", "acked_by", "acked_at")
SELECT c."id", o.new_version, a."relation", a."comment", a."acked_by", a."acked_at"
FROM old_acks a JOIN old_cards o ON o."id" = a."card_id" JOIN "report_cards" c ON c."period_id" = o."period_id" AND c."student_id" = o."student_id";
DROP TABLE old_acks, old_cards, old_entries;

CREATE INDEX "report_cards_student_id_idx" ON "report_cards"("student_id");
CREATE INDEX "report_cards_class_id_idx" ON "report_cards"("class_id");
CREATE INDEX "report_cards_updated_by_idx" ON "report_cards"("updated_by");
CREATE INDEX "report_card_versions_sent_by_idx" ON "report_card_versions"("sent_by");
CREATE INDEX "report_card_subjects_subject_id_idx" ON "report_card_subjects"("subject_id");
CREATE INDEX "report_acks_acked_by_idx" ON "report_acks"("acked_by");
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "report_periods"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "report_cards_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "report_cards_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "report_cards_updated_by_fkey" FOREIGN KEY ("updated_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "report_card_versions" ADD CONSTRAINT "report_card_versions_card_id_fkey" FOREIGN KEY ("card_id") REFERENCES "report_cards"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "report_card_versions_sent_by_fkey" FOREIGN KEY ("sent_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "report_card_subjects" ADD CONSTRAINT "report_card_subjects_card_id_version_fkey" FOREIGN KEY ("card_id", "version") REFERENCES "report_card_versions"("card_id", "version") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "report_card_subjects_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "report_card_regular_scores" ADD CONSTRAINT "report_card_regular_scores_card_id_version_subject_id_fkey" FOREIGN KEY ("card_id", "version", "subject_id") REFERENCES "report_card_subjects"("card_id", "version", "subject_id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "report_acks" ADD CONSTRAINT "report_acks_card_id_version_fkey" FOREIGN KEY ("card_id", "version") REFERENCES "report_card_versions"("card_id", "version") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "report_acks_acked_by_fkey" FOREIGN KEY ("acked_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TRIGGER report_card_versions_next BEFORE INSERT ON report_card_versions FOR EACH ROW EXECUTE FUNCTION trg_next_version();
CREATE TRIGGER report_card_versions_append_only BEFORE UPDATE OR DELETE ON report_card_versions FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER report_card_subjects_append_only BEFORE UPDATE OR DELETE ON report_card_subjects FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER report_card_regular_scores_append_only BEFORE UPDATE OR DELETE ON report_card_regular_scores FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER report_acks_append_only BEFORE UPDATE OR DELETE ON report_acks FOR EACH ROW EXECUTE FUNCTION trg_append_only();
