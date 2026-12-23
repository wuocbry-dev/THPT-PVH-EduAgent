-- Tên lớp = số khối + phần sau ("10" + "A1", "10" + " Toán"), nên chỉ lưu phần sau, không lặp lại số khối.
-- Dữ liệu cũ phải đặt tên bắt đầu bằng đúng số khối: khác thì dừng để sửa tên lớp trước.
DO $$
DECLARE v_bad text;
BEGIN
  SELECT string_agg(c.name, ', ') INTO v_bad
  FROM classes c JOIN grades g ON g.id = c.grade_id
  WHERE c.name !~ ('^' || g.level || ' ?\S');
  IF v_bad IS NOT NULL THEN
    RAISE EXCEPTION 'Tên lớp phải bắt đầu bằng số khối; hãy đổi tên trước khi chuyển đổi: %', v_bad;
  END IF;
END $$;

ALTER TABLE "classes" ADD COLUMN "section" VARCHAR(20);
UPDATE "classes" c SET "section" = rtrim(substr(c."name", length(g."level"::text) + 1)) FROM "grades" g WHERE g."id" = c."grade_id";
ALTER TABLE "classes" ALTER COLUMN "section" SET NOT NULL;
DROP INDEX "classes_school_year_id_name_key";
ALTER TABLE "classes" DROP COLUMN "name";
CREATE UNIQUE INDEX "classes_school_year_id_grade_id_section_key" ON "classes"("school_year_id", "grade_id", "section");
-- Được có dấu và khoảng trắng; chỉ chặn trống và khoảng trắng thừa ở hai đầu (trừ một khoảng trắng sau số khối).
ALTER TABLE "classes" ADD CONSTRAINT "classes_check_1" CHECK ("section" ~ '^ ?\S(.*\S)?$');
COMMENT ON COLUMN "classes"."section" IS 'Ký hiệu lớp trong khối (A1, A2, Toán…)';

CREATE OR REPLACE FUNCTION trg_enrollment_one_class_per_year() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_other text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('class_enrollments', NEW.student_id));
  SELECT g.level || c.section INTO v_other
  FROM class_enrollments e JOIN classes c ON c.id = e.class_id JOIN grades g ON g.id = c.grade_id
  WHERE e.student_id = NEW.student_id AND e.id <> NEW.id
    AND c.school_year_id = (SELECT school_year_id FROM classes WHERE id = NEW.class_id)
  LIMIT 1;
  IF v_other IS NOT NULL THEN
    RAISE EXCEPTION 'Học sinh % đã thuộc lớp % trong năm học này', NEW.student_id, v_other USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
