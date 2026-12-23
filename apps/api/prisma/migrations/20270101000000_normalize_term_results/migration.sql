-- Tổng kết theo dạng chuẩn 3:
--  - grading_policies: công thức điểm và ngưỡng xếp loại thành bảng; kết quả đã chốt tham chiếu quy chế đã dùng (bỏ cột rules).
--  - term_results: chỉ còn định danh của kết quả đã chốt; giá trị nằm ở term_result_versions và term_result_subjects (bỏ JSON).
--  - Dữ liệu cũ (cấu hình scores.*, bản chụp, lịch sử) được chuyển sang, không mất dòng nào.

CREATE TABLE "grading_policies" (
  "id" BIGSERIAL NOT NULL,
  "name" VARCHAR(120) NOT NULL,
  "effective_from" DATE NOT NULL,
  "regular_weight" SMALLINT NOT NULL DEFAULT 1,
  "mid_weight" SMALLINT NOT NULL DEFAULT 2,
  "final_weight" SMALLINT NOT NULL DEFAULT 3,
  "good_min" DECIMAL(4,2) NOT NULL DEFAULT 6.5,
  "good_high_min" DECIMAL(4,2) NOT NULL DEFAULT 8.0,
  "fair_min" DECIMAL(4,2) NOT NULL DEFAULT 5.0,
  "fair_high_min" DECIMAL(4,2) NOT NULL DEFAULT 6.5,
  "high_count" SMALLINT NOT NULL DEFAULT 6,
  "pass_floor" DECIMAL(4,2) NOT NULL DEFAULT 3.5,
  "comment_regular_count" SMALLINT NOT NULL DEFAULT 2,
  "created_by" BIGINT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "grading_policies_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "grading_policies_check_1" CHECK ("good_min" <= "good_high_min"),
  CONSTRAINT "grading_policies_check_2" CHECK ("fair_min" <= "fair_high_min"),
  CONSTRAINT "grading_policies_check_3" CHECK ("pass_floor" <= "fair_min")
);
CREATE UNIQUE INDEX "grading_policies_name_key" ON "grading_policies"("name");
CREATE INDEX "grading_policies_created_by_idx" ON "grading_policies"("created_by");
ALTER TABLE "grading_policies" ADD CONSTRAINT "grading_policies_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
INSERT INTO "grading_policies" ("name", "effective_from") VALUES ('Thông tư 22/2021/TT-BGDĐT', DATE '2021-09-01');

-- Quy chế tương ứng với một cặp (quy tắc xếp loại, công thức) dạng JSON cũ; chưa có thì thêm. Tham số không có cột riêng
-- lưu ở system_settings `scores.policy.<id>` khi khác mặc định (cùng cấu trúc với grading-policy.ts).
CREATE FUNCTION pg_temp.policy_of(r jsonb, f jsonb, p_from date, p_by bigint) RETURNS bigint LANGUAGE plpgsql AS $$
DECLARE
  d_f constant jsonb := '{"weights":{"THUONG_XUYEN":1,"GIUA_KY":2,"CUOI_KY":3},"regularMin":[{"maxPeriodsPerWeek":1,"count":2},{"maxPeriodsPerWeek":2,"count":3}],"regularMinOther":4,"yearWeights":[1,2],"decimals":1}';
  d_r constant jsonb := '{"comment":{"regularCount":2,"requireAllPass":true},"learning":{"TOT":{"maxCommentFail":0,"minEvery":6.5,"atLeastCount":6,"atLeastMin":8},"KHA":{"maxCommentFail":0,"minEvery":5,"atLeastCount":6,"atLeastMin":6.5},"DAT":{"maxCommentFail":1,"minEvery":3.5,"atLeastCount":6,"atLeastMin":5}},"conductYear":{"TOT":{"TOT":"TOT","KHA":"TOT","DAT":"KHA","CHUA_DAT":"KHA"},"KHA":{"TOT":"KHA","KHA":"KHA","DAT":"DAT","CHUA_DAT":"DAT"},"DAT":{"TOT":"KHA","KHA":"DAT","DAT":"DAT","CHUA_DAT":"DAT"},"CHUA_DAT":{"TOT":"CHUA_DAT","KHA":"CHUA_DAT","DAT":"CHUA_DAT","CHUA_DAT":"CHUA_DAT"}},"maxAbsences":45,"retestBelow":5,"excellent":{"count":6,"min":9}}';
  v_extras jsonb;
  v_default jsonb;
  v_id bigint;
BEGIN
  r := coalesce(r, d_r);
  f := coalesce(f, d_f);
  SELECT jsonb_build_object('formula', x.f - 'weights', 'ranking', jsonb_build_object(
           'requireAllPass', x.r #> '{comment,requireAllPass}',
           'maxCommentFail', jsonb_build_object('TOT', x.r #> '{learning,TOT,maxCommentFail}', 'KHA', x.r #> '{learning,KHA,maxCommentFail}', 'DAT', x.r #> '{learning,DAT,maxCommentFail}'),
           'atLeastCount', jsonb_build_object('KHA', x.r #> '{learning,KHA,atLeastCount}', 'DAT', x.r #> '{learning,DAT,atLeastCount}'),
           'passHighMin', x.r #> '{learning,DAT,atLeastMin}',
           'conductYear', x.r -> 'conductYear', 'maxAbsences', x.r -> 'maxAbsences', 'retestBelow', x.r -> 'retestBelow', 'excellent', x.r -> 'excellent'))
    INTO v_extras FROM (SELECT r, f) x;
  SELECT jsonb_build_object('formula', d_f - 'weights', 'ranking', jsonb_build_object(
           'requireAllPass', true, 'maxCommentFail', '{"TOT":0,"KHA":0,"DAT":1}'::jsonb, 'atLeastCount', '{"KHA":6,"DAT":6}'::jsonb, 'passHighMin', 5,
           'conductYear', d_r -> 'conductYear', 'maxAbsences', 45, 'retestBelow', 5, 'excellent', d_r -> 'excellent')) INTO v_default;

  SELECT p.id INTO v_id FROM grading_policies p
  LEFT JOIN system_settings s ON s.key = 'scores.policy.' || p.id
  WHERE p.regular_weight = (f #>> '{weights,THUONG_XUYEN}')::int AND p.mid_weight = (f #>> '{weights,GIUA_KY}')::int AND p.final_weight = (f #>> '{weights,CUOI_KY}')::int
    AND p.good_min = (r #>> '{learning,TOT,minEvery}')::numeric AND p.good_high_min = (r #>> '{learning,TOT,atLeastMin}')::numeric
    AND p.fair_min = (r #>> '{learning,KHA,minEvery}')::numeric AND p.fair_high_min = (r #>> '{learning,KHA,atLeastMin}')::numeric
    AND p.high_count = (r #>> '{learning,TOT,atLeastCount}')::int AND p.pass_floor = (r #>> '{learning,DAT,minEvery}')::numeric
    AND p.comment_regular_count = (r #>> '{comment,regularCount}')::int
    AND coalesce(s.value::jsonb, v_default) = v_extras
  ORDER BY p.id LIMIT 1;
  IF v_id IS NOT NULL THEN RETURN v_id; END IF;

  INSERT INTO grading_policies (name, effective_from, regular_weight, mid_weight, final_weight, good_min, good_high_min, fair_min, fair_high_min, high_count, pass_floor, comment_regular_count, created_by)
  VALUES ('Quy chế của trường ' || (SELECT count(*) FROM grading_policies), p_from,
          (f #>> '{weights,THUONG_XUYEN}')::int, (f #>> '{weights,GIUA_KY}')::int, (f #>> '{weights,CUOI_KY}')::int,
          (r #>> '{learning,TOT,minEvery}')::numeric, (r #>> '{learning,TOT,atLeastMin}')::numeric, (r #>> '{learning,KHA,minEvery}')::numeric, (r #>> '{learning,KHA,atLeastMin}')::numeric,
          (r #>> '{learning,TOT,atLeastCount}')::int, (r #>> '{learning,DAT,minEvery}')::numeric, (r #>> '{comment,regularCount}')::int, p_by)
  RETURNING id INTO v_id;
  IF v_extras <> v_default THEN
    INSERT INTO system_settings (key, value, updated_by, updated_at) VALUES ('scores.policy.' || v_id, v_extras::text, p_by, now());
  END IF;
  RETURN v_id;
END $$;

-- Quy tắc của các bản đã chốt trước, quy chế đang áp dụng (cấu hình hiện tại) sau cùng nên có id lớn nhất trong cùng ngày hiệu lực.
ALTER TABLE "term_results" ADD COLUMN "policy_id" BIGINT, ADD COLUMN "term" SMALLINT;
UPDATE "term_results" t SET "policy_id" = m.policy_id
FROM (SELECT x.rules, pg_temp.policy_of(x.rules -> 'ranking', x.rules -> 'formula', x.first_day, NULL) AS policy_id
      FROM (SELECT "rules" AS rules, min("finalized_at")::date AS first_day FROM "term_results" GROUP BY 1 ORDER BY 2) x) m
WHERE t."rules" = m.rules;
DO $$
DECLARE r jsonb; f jsonb; v_by bigint; v_id bigint;
BEGIN
  SELECT value::jsonb, updated_by INTO r, v_by FROM system_settings WHERE key = 'scores.ranking';
  SELECT value::jsonb, coalesce(v_by, updated_by) INTO f, v_by FROM system_settings WHERE key = 'scores.formula';
  IF r IS NULL AND f IS NULL THEN
    v_id := (SELECT min(id) FROM grading_policies);
  ELSE
    v_id := pg_temp.policy_of(r, f, current_date, v_by);
  END IF;
  -- Quy chế đang áp dụng phải là bản có ngày hiệu lực mới nhất.
  IF EXISTS (SELECT 1 FROM grading_policies p, grading_policies c WHERE c.id = v_id AND p.id <> v_id AND (p.effective_from, p.id) > (c.effective_from, c.id)) THEN
    UPDATE grading_policies SET effective_from = (SELECT max(effective_from) + 1 FROM grading_policies) WHERE id = v_id;
  END IF;
  DELETE FROM system_settings WHERE key IN ('scores.formula', 'scores.ranking');
END $$;
UPDATE "term_results" t SET "term" = s."number" FROM "semesters" s WHERE s."id" = t."semester_id";

CREATE TYPE "term_result_source" AS ENUM ('FINALIZE', 'ADJUST', 'CONDUCT', 'SUMMER');
CREATE TABLE "term_result_versions" (
  "term_result_id" BIGINT NOT NULL,
  "version" SMALLINT NOT NULL,
  "learning" "result_level",
  "conduct" "result_level",
  "absences" SMALLINT,
  "outcome" "year_outcome",
  "title" "student_title",
  "summer_result" "score_verdict",
  "source" "term_result_source" NOT NULL,
  "reason" VARCHAR(300),
  "changed_by" BIGINT NOT NULL,
  "changed_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "term_result_versions_pkey" PRIMARY KEY ("term_result_id", "version"),
  CONSTRAINT "term_result_versions_check_1" CHECK ("version" >= 1),
  CONSTRAINT "term_result_versions_check_2" CHECK ("absences" IS NULL OR "absences" >= 0)
);
CREATE TABLE "term_result_subjects" (
  "term_result_id" BIGINT NOT NULL,
  "version" SMALLINT NOT NULL,
  "subject_id" BIGINT NOT NULL,
  "average" DECIMAL(4,2),
  "verdict" "score_verdict",
  "retest_value" DECIMAL(4,2),
  "missing_reason" VARCHAR(200),
  CONSTRAINT "term_result_subjects_pkey" PRIMARY KEY ("term_result_id", "version", "subject_id"),
  CONSTRAINT "term_result_subjects_check_1" CHECK ("average" IS NULL OR "average" BETWEEN 0 AND 10),
  CONSTRAINT "term_result_subjects_check_2" CHECK (NOT ("average" IS NOT NULL AND "verdict" IS NOT NULL))
);
-- Huỷ đợt thi (CANCEL) là một dạng điều chỉnh điểm; lý do vẫn ở cột reason.
INSERT INTO "term_result_versions" ("term_result_id", "version", "learning", "conduct", "absences", "outcome", "title", "summer_result", "source", "reason", "changed_by", "changed_at")
SELECT h."term_result_id", row_number() OVER (PARTITION BY h."term_result_id" ORDER BY h."version"),
       (h."snapshot" ->> 'learning')::"result_level", (h."snapshot" ->> 'conduct')::"result_level", (h."snapshot" ->> 'absences')::smallint,
       (h."snapshot" ->> 'outcome')::"year_outcome", (h."snapshot" ->> 'title')::"student_title", (h."snapshot" ->> 'summerResult')::"score_verdict",
       (CASE h."source" WHEN 'CANCEL' THEN 'ADJUST' ELSE h."source" END)::"term_result_source", h."reason", h."changed_by", h."changed_at"
FROM "term_result_history" h;
INSERT INTO "term_result_versions" ("term_result_id", "version", "learning", "conduct", "absences", "outcome", "title", "summer_result", "source", "changed_by", "changed_at")
SELECT t."id", 1, t."learning", t."conduct", t."absences", t."outcome", t."title", t."summer_result", 'FINALIZE', t."finalized_by", t."finalized_at"
FROM "term_results" t WHERE NOT EXISTS (SELECT 1 FROM "term_result_versions" v WHERE v."term_result_id" = t."id");
INSERT INTO "term_result_subjects" ("term_result_id", "version", "subject_id", "average", "verdict", "retest_value", "missing_reason")
SELECT x.id, x.version, (s ->> 'subjectId')::bigint, (s ->> 'average')::numeric, (s ->> 'verdict')::"score_verdict",
       CASE s #>> '{retest,verdict}' WHEN 'PASS' THEN 1 WHEN 'FAIL' THEN 0 ELSE (s #>> '{retest,value}')::numeric END,
       CASE WHEN (s ->> 'exempt')::boolean THEN 'Miễn'
            ELSE left(nullif((SELECT string_agg(m, '; ') FROM jsonb_array_elements_text(coalesce(s -> 'missing', '[]')) m), ''), 200) END
FROM (
  SELECT h."term_result_id" AS id, row_number() OVER (PARTITION BY h."term_result_id" ORDER BY h."version") AS version, h."snapshot" -> 'data' AS data FROM "term_result_history" h
  UNION ALL
  SELECT t."id", 1, t."data" FROM "term_results" t WHERE NOT EXISTS (SELECT 1 FROM "term_result_history" h WHERE h."term_result_id" = t."id")
) x, jsonb_array_elements(coalesce(x.data -> 'subjects', '[]')) s
WHERE EXISTS (SELECT 1 FROM "subjects" sub WHERE sub."id" = (s ->> 'subjectId')::bigint);

DROP TABLE "term_result_history";
DROP INDEX "term_results_semester_unique", "term_results_year_unique", "term_results_school_year_id_semester_id_class_id_idx";
ALTER TABLE "term_results" DROP CONSTRAINT "term_results_year_only", DROP CONSTRAINT "term_results_absences", DROP CONSTRAINT "term_results_semester_id_fkey",
  DROP COLUMN "semester_id", DROP COLUMN "learning", DROP COLUMN "conduct", DROP COLUMN "absences", DROP COLUMN "initial_outcome", DROP COLUMN "outcome",
  DROP COLUMN "title", DROP COLUMN "summer_result", DROP COLUMN "data", DROP COLUMN "rules", DROP COLUMN "version", DROP COLUMN "updated_at",
  ALTER COLUMN "policy_id" SET NOT NULL,
  ADD CONSTRAINT "term_results_check_1" CHECK ("term" IS NULL OR "term" IN (1, 2)),
  ADD CONSTRAINT "term_results_student_id_school_year_id_term_key" UNIQUE NULLS NOT DISTINCT ("student_id", "school_year_id", "term"),
  ADD CONSTRAINT "term_results_policy_id_fkey" FOREIGN KEY ("policy_id") REFERENCES "grading_policies"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE INDEX "term_results_school_year_id_idx" ON "term_results"("school_year_id");
CREATE INDEX "term_results_class_id_idx" ON "term_results"("class_id");
CREATE INDEX "term_results_policy_id_idx" ON "term_results"("policy_id");
CREATE INDEX "term_results_finalized_by_idx" ON "term_results"("finalized_by");
CREATE INDEX "term_result_versions_changed_by_idx" ON "term_result_versions"("changed_by");
CREATE INDEX "term_result_subjects_subject_id_idx" ON "term_result_subjects"("subject_id");
ALTER TABLE "term_result_versions" ADD CONSTRAINT "term_result_versions_term_result_id_fkey" FOREIGN KEY ("term_result_id") REFERENCES "term_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "term_result_versions_changed_by_fkey" FOREIGN KEY ("changed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "term_result_subjects" ADD CONSTRAINT "term_result_subjects_term_result_id_version_fkey" FOREIGN KEY ("term_result_id", "version") REFERENCES "term_result_versions"("term_result_id", "version") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "term_result_subjects_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Phiên bản tăng liên tiếp và chỉ thêm.
CREATE FUNCTION trg_next_version() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_max smallint;
BEGIN
  IF TG_TABLE_NAME = 'term_result_versions' THEN
    SELECT max(version) INTO v_max FROM term_result_versions WHERE term_result_id = NEW.term_result_id;
  ELSE
    SELECT max(version) INTO v_max FROM report_card_versions WHERE card_id = NEW.card_id;
  END IF;
  IF NEW.version <> coalesce(v_max, 0) + 1 THEN
    RAISE EXCEPTION 'Phiên bản phải là % (tăng liên tiếp)', coalesce(v_max, 0) + 1 USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER term_result_versions_next BEFORE INSERT ON term_result_versions FOR EACH ROW EXECUTE FUNCTION trg_next_version();
CREATE TRIGGER term_result_versions_append_only BEFORE UPDATE OR DELETE ON term_result_versions FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER term_result_subjects_append_only BEFORE UPDATE OR DELETE ON term_result_subjects FOR EACH ROW EXECUTE FUNCTION trg_append_only();
