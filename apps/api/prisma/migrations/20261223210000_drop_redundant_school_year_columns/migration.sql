-- Năm học của bản ghi trong lớp, lần chuyển lớp và phân công suy ra từ lớp (classes.school_year_id), không lưu lặp nữa.
-- Dữ liệu cũ phải khớp trước khi bỏ cột: lệch thì dừng để kiểm tra bằng tay.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM class_enrollments e JOIN classes c ON c.id = e.class_id WHERE c.school_year_id <> e.school_year_id)
     OR EXISTS (SELECT 1 FROM class_transfers t JOIN classes f ON f.id = t.from_class_id JOIN classes d ON d.id = t.to_class_id
                WHERE f.school_year_id <> t.school_year_id OR d.school_year_id <> t.school_year_id)
     OR EXISTS (SELECT 1 FROM teaching_assignments a JOIN classes c ON c.id = a.class_id WHERE c.school_year_id <> a.school_year_id) THEN
    RAISE EXCEPTION 'Có bản ghi mang năm học khác năm học của lớp; hãy sửa dữ liệu trước khi chuyển đổi';
  END IF;
END $$;

ALTER TABLE "class_enrollments" DROP COLUMN "school_year_id";
CREATE UNIQUE INDEX "class_enrollments_student_id_class_id_key" ON "class_enrollments"("student_id", "class_id");

ALTER TABLE "class_transfers" DROP COLUMN "school_year_id";
CREATE INDEX "class_transfers_student_id_idx" ON "class_transfers"("student_id");

ALTER TABLE "teaching_assignments" DROP COLUMN "school_year_id";

-- Mỗi học sinh chỉ thuộc một lớp trong một năm học. Khoá theo học sinh để hai giao dịch cùng lúc không cùng lọt qua.
CREATE FUNCTION trg_enrollment_one_class_per_year() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_other text;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtextextended('class_enrollments', NEW.student_id));
  SELECT c.name INTO v_other
  FROM class_enrollments e JOIN classes c ON c.id = e.class_id
  WHERE e.student_id = NEW.student_id AND e.id <> NEW.id
    AND c.school_year_id = (SELECT school_year_id FROM classes WHERE id = NEW.class_id)
  LIMIT 1;
  IF v_other IS NOT NULL THEN
    RAISE EXCEPTION 'Học sinh % đã thuộc lớp % trong năm học này', NEW.student_id, v_other USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER class_enrollments_one_per_year BEFORE INSERT OR UPDATE OF student_id, class_id ON class_enrollments
  FOR EACH ROW EXECUTE FUNCTION trg_enrollment_one_class_per_year();

CREATE FUNCTION trg_transfer_same_year() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (SELECT school_year_id FROM classes WHERE id = NEW.from_class_id)
     <> (SELECT school_year_id FROM classes WHERE id = NEW.to_class_id) THEN
    RAISE EXCEPTION 'Chỉ chuyển lớp trong cùng một năm học' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER class_transfers_same_year BEFORE INSERT OR UPDATE OF from_class_id, to_class_id ON class_transfers
  FOR EACH ROW EXECUTE FUNCTION trg_transfer_same_year();

-- Học kỳ phân công phải thuộc năm của lớp; một lớp–môn không vừa có phân công cả năm vừa có phân công theo học kỳ.
CREATE FUNCTION trg_assignment_scope() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.semester_id IS NOT NULL AND
     (SELECT school_year_id FROM semesters WHERE id = NEW.semester_id)
     <> (SELECT school_year_id FROM classes WHERE id = NEW.class_id) THEN
    RAISE EXCEPTION 'Học kỳ phân công không thuộc năm học của lớp' USING ERRCODE = 'check_violation';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('teaching_assignments:' || NEW.class_id, NEW.subject_id));
  IF EXISTS (SELECT 1 FROM teaching_assignments a
             WHERE a.class_id = NEW.class_id AND a.subject_id = NEW.subject_id AND a.id <> NEW.id
               AND (a.semester_id IS NULL) <> (NEW.semester_id IS NULL)) THEN
    RAISE EXCEPTION 'Lớp–môn này đã có phân công ở phạm vi khác (cả năm hoặc theo học kỳ)' USING ERRCODE = 'unique_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER teaching_assignments_scope BEFORE INSERT OR UPDATE OF class_id, subject_id, semester_id ON teaching_assignments
  FOR EACH ROW EXECUTE FUNCTION trg_assignment_scope();
