-- Đợt thi, điểm, rèn luyện: bỏ cột suy ra được, khối theo khoá ngoại, lịch sử do trigger ghi.

-- Khối của đợt giữa kỳ/cuối kỳ: grade_level → grade_id. Trạng thái huỷ/công bố suy từ cancelled_at/published_at.
ALTER TABLE assessments ADD COLUMN grade_id bigint;
UPDATE assessments a SET grade_id = g.id FROM grades g WHERE g.level = a.grade_level;
ALTER TABLE assessments DROP CONSTRAINT assessments_cancel_fields, DROP CONSTRAINT assessments_grade_level;
UPDATE assessments SET cancel_reason = coalesce(cancel_reason, 'Không ghi lý do'), cancelled_by = coalesce(cancelled_by, created_by)
  WHERE cancelled_at IS NOT NULL;
ALTER TABLE assessments DROP COLUMN grade_level, DROP COLUMN status,
  ADD CONSTRAINT assessments_grade_id_fkey FOREIGN KEY (grade_id) REFERENCES grades (id) ON DELETE SET NULL ON UPDATE CASCADE,
  ADD CONSTRAINT assessments_check_1 CHECK ((cancelled_at IS NULL) = (cancel_reason IS NULL)),
  ADD CONSTRAINT assessments_check_2 CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL));

UPDATE assessment_classes c SET published_at = CASE WHEN c.status = 'PUBLISHED' THEN coalesce(c.published_at, a.created_at) END,
    published_by = CASE WHEN c.status = 'PUBLISHED' THEN coalesce(c.published_by, a.created_by) END
  FROM assessments a WHERE a.id = c.assessment_id;
ALTER TABLE assessment_classes DROP COLUMN status,
  ADD CONSTRAINT assessment_classes_check_1 CHECK ((published_at IS NULL) = (published_by IS NULL));
DROP TYPE "AssessmentStatus", "AssessmentClassStatus";

-- Lịch sử điểm và rèn luyện: loại thay đổi suy từ giá trị cũ/mới; nguồn là kiểu liệt kê.
CREATE TYPE score_source AS ENUM ('GRID', 'EXCEL', 'EXEMPT', 'ADJUST');
CREATE TYPE conduct_source AS ENUM ('GRID', 'REOPEN');
ALTER TABLE score_history DROP CONSTRAINT score_history_action, DROP CONSTRAINT score_history_source, DROP COLUMN action,
  ALTER COLUMN source TYPE score_source USING source::score_source,
  ADD CONSTRAINT score_history_check_1 CHECK (NOT (old_status IS NULL AND new_status IS NULL));
ALTER TABLE conduct_history DROP CONSTRAINT conduct_history_action, DROP COLUMN action, DROP COLUMN class_id,
  ALTER COLUMN source TYPE conduct_source USING source::conduct_source,
  ADD CONSTRAINT conduct_history_semester_id_fkey FOREIGN KEY (semester_id) REFERENCES semesters (id) ON DELETE RESTRICT ON UPDATE CASCADE;

-- Lớp của đề nghị suy từ điểm đang nhập (hoặc lớp của học sinh lúc gửi).
ALTER TABLE score_adjustments DROP COLUMN class_id;

-- Bảng chỉ thêm: một hàm chung, chỉ cho sửa/xoá khi giao dịch đặt SET LOCAL thpt.allow_history_purge = 'on'.
CREATE OR REPLACE FUNCTION trg_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF coalesce(current_setting('thpt.allow_history_purge', true), 'off') = 'on' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  RAISE EXCEPTION 'Bảng % chỉ cho thêm dữ liệu, không được sửa hay xóa', TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END $$;

DROP TRIGGER score_history_no_update ON score_history;
DROP TRIGGER score_history_no_truncate ON score_history;
DROP TRIGGER conduct_history_no_update ON conduct_history;
DROP TRIGGER conduct_history_no_truncate ON conduct_history;
DROP TRIGGER term_result_history_no_update ON term_result_history;
DROP TRIGGER term_result_history_no_truncate ON term_result_history;
DROP TRIGGER report_cards_no_update ON report_cards;
DROP TRIGGER report_cards_no_truncate ON report_cards;
DROP TRIGGER report_acks_no_update ON report_acks;
DROP TRIGGER report_acks_no_truncate ON report_acks;
DROP FUNCTION score_history_immutable();
DROP FUNCTION report_card_immutable();
CREATE TRIGGER score_history_append_only BEFORE UPDATE OR DELETE ON score_history FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER conduct_history_append_only BEFORE UPDATE OR DELETE ON conduct_history FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER term_result_history_append_only BEFORE UPDATE OR DELETE ON term_result_history FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER report_cards_append_only BEFORE UPDATE OR DELETE ON report_cards FOR EACH ROW EXECUTE FUNCTION trg_append_only();
CREATE TRIGGER report_acks_append_only BEFORE UPDATE OR DELETE ON report_acks FOR EACH ROW EXECUTE FUNCTION trg_append_only();

DROP TRIGGER scores_grading_type ON scores;
DROP FUNCTION scores_match_grading_type();

-- ───────── 7. Điểm: đúng hình thức đánh giá của môn, học sinh thuộc lớp, đợt chưa hủy ─────────
CREATE OR REPLACE FUNCTION trg_score_checks() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_type grading_type;
BEGIN
  SELECT s.grading_type INTO v_type FROM assessments a JOIN subjects s ON s.id = a.subject_id WHERE a.id = NEW.assessment_id;
  IF v_type = 'SCORE' AND NEW.verdict IS NOT NULL THEN
    RAISE EXCEPTION 'Môn đánh giá bằng điểm số không nhận kết quả Đạt/Chưa đạt' USING ERRCODE = 'check_violation';
  ELSIF v_type = 'COMMENT' AND NEW.value IS NOT NULL THEN
    RAISE EXCEPTION 'Môn đánh giá bằng nhận xét không nhận điểm số' USING ERRCODE = 'check_violation';
  END IF;
  -- Lớp lúc nhập điểm: lớp hiện tại của học sinh, hoặc lớp cũ trước khi chuyển lớp (điểm đi theo học sinh).
  IF NOT EXISTS (SELECT 1 FROM class_enrollments WHERE student_id = NEW.student_id AND class_id = NEW.class_id)
     AND NOT EXISTS (SELECT 1 FROM class_transfers WHERE student_id = NEW.student_id AND from_class_id = NEW.class_id) THEN
    RAISE EXCEPTION 'Học sinh % không thuộc lớp %', NEW.student_id, NEW.class_id USING ERRCODE = 'foreign_key_violation';
  END IF;
  IF EXISTS (SELECT 1 FROM assessments WHERE id = NEW.assessment_id AND cancelled_at IS NOT NULL) THEN
    RAISE EXCEPTION 'Đợt kiểm tra đã bị hủy' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER scores_checks BEFORE INSERT OR UPDATE ON scores
  FOR EACH ROW EXECUTE FUNCTION trg_score_checks();

-- ───────── 8. Lịch sử điểm ghi tự động ─────────
-- Ứng dụng đặt nguồn/người thay đổi bằng SET LOCAL thpt.score_source / thpt.user_id / thpt.approved_by / thpt.reason.
CREATE OR REPLACE FUNCTION trg_score_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_source score_source := coalesce(nullif(current_setting('thpt.score_source', true), ''), 'GRID')::score_source;
  v_user bigint := nullif(current_setting('thpt.user_id', true), '')::bigint;
  v_approver bigint := nullif(current_setting('thpt.approved_by', true), '')::bigint;
  v_reason text := nullif(current_setting('thpt.reason', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO score_history (assessment_id, student_id, old_value, old_verdict, old_status, note, reason, source, changed_by, approved_by)
    VALUES (OLD.assessment_id, OLD.student_id, OLD.value, OLD.verdict, OLD.status, OLD.note, v_reason, v_source,
            coalesce(v_user, OLD.entered_by), v_approver);
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    INSERT INTO score_history (assessment_id, student_id, new_value, new_verdict, new_status, note, reason, source, changed_by, approved_by)
    VALUES (NEW.assessment_id, NEW.student_id, NEW.value, NEW.verdict, NEW.status, NEW.note, v_reason, v_source,
            coalesce(v_user, NEW.entered_by), v_approver);
  ELSIF (OLD.value, OLD.verdict, OLD.status, OLD.note) IS DISTINCT FROM (NEW.value, NEW.verdict, NEW.status, NEW.note) THEN
    INSERT INTO score_history (assessment_id, student_id, old_value, new_value, old_verdict, new_verdict, old_status, new_status,
                               note, reason, source, changed_by, approved_by)
    VALUES (NEW.assessment_id, NEW.student_id, OLD.value, NEW.value, OLD.verdict, NEW.verdict, OLD.status, NEW.status,
            NEW.note, v_reason, v_source, coalesce(v_user, NEW.entered_by), v_approver);
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER scores_history AFTER INSERT OR UPDATE OR DELETE ON scores
  FOR EACH ROW EXECUTE FUNCTION trg_score_history();

-- ───────── 9. Lịch sử rèn luyện ghi tự động ─────────
CREATE OR REPLACE FUNCTION trg_conduct_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  v_source conduct_source := coalesce(nullif(current_setting('thpt.conduct_source', true), ''), 'GRID')::conduct_source;
  v_user bigint := nullif(current_setting('thpt.user_id', true), '')::bigint;
BEGIN
  IF TG_OP = 'DELETE' THEN
    INSERT INTO conduct_history (student_id, semester_id, old_level, old_absences_excused, old_absences_unexcused, source, changed_by)
    VALUES (OLD.student_id, OLD.semester_id, OLD.level, OLD.absences_excused, OLD.absences_unexcused, v_source, coalesce(v_user, OLD.rated_by));
    RETURN OLD;
  ELSIF TG_OP = 'INSERT' THEN
    INSERT INTO conduct_history (student_id, semester_id, new_level, new_absences_excused, new_absences_unexcused, comment, source, changed_by)
    VALUES (NEW.student_id, NEW.semester_id, NEW.level, NEW.absences_excused, NEW.absences_unexcused, NEW.comment, v_source, coalesce(v_user, NEW.rated_by));
  ELSIF TG_OP = 'UPDATE' AND (OLD.level, OLD.absences_excused, OLD.absences_unexcused, OLD.comment)
        IS DISTINCT FROM (NEW.level, NEW.absences_excused, NEW.absences_unexcused, NEW.comment) THEN
    INSERT INTO conduct_history (student_id, semester_id, old_level, new_level, old_absences_excused, new_absences_excused,
                                 old_absences_unexcused, new_absences_unexcused, comment, source, changed_by)
    VALUES (NEW.student_id, NEW.semester_id, OLD.level, NEW.level, OLD.absences_excused, NEW.absences_excused,
            OLD.absences_unexcused, NEW.absences_unexcused, NEW.comment, v_source, coalesce(v_user, NEW.rated_by));
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER conduct_ratings_history AFTER INSERT OR UPDATE OR DELETE ON conduct_ratings
  FOR EACH ROW EXECUTE FUNCTION trg_conduct_history();
