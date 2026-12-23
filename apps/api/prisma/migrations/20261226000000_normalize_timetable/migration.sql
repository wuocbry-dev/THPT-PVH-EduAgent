-- Thời khoá biểu: tiết học chỉ còn lớp–môn–phòng, giáo viên suy từ phân công; dạy thay, gợi ý và thông báo lớp bỏ cột suy ra được.

-- Phiên bản: bản nháp chưa có người/giờ công bố, bản đã công bố có đủ.
UPDATE timetables SET published_at = NULL, published_by = NULL WHERE status = 'DRAFT';
UPDATE timetables SET published_at = coalesce(published_at, created_at), published_by = coalesce(published_by, created_by) WHERE status <> 'DRAFT';
ALTER TABLE timetables RENAME CONSTRAINT timetables_effective_check TO timetables_check_2;
ALTER TABLE timetables
  ADD CONSTRAINT timetables_check_1 CHECK ((status = 'DRAFT') = (published_at IS NULL)),
  ADD CONSTRAINT timetables_check_3 CHECK ((published_at IS NULL) = (published_by IS NULL));

-- Tiết: khoá (phiên bản, lớp, thứ, tiết).
ALTER TABLE timetable_slots ADD COLUMN subject_id bigint;
UPDATE timetable_slots s SET subject_id = a.subject_id FROM teaching_assignments a WHERE a.id = s.assignment_id;
-- Phòng không đúng loại phòng của môn thì để trống cho BGH chọn lại.
UPDATE timetable_slots s SET room_id = NULL FROM subjects sj, rooms r
  WHERE sj.id = s.subject_id AND r.id = s.room_id AND sj.room_kind_id IS NOT NULL AND sj.room_kind_id <> r.room_kind_id;
DROP INDEX timetable_slots_teacher_unique, timetable_slots_class_unique, timetable_slots_room_unique;
ALTER TABLE timetable_slots DROP CONSTRAINT timetable_slots_day_period_check, DROP CONSTRAINT timetable_slots_pkey, DROP CONSTRAINT timetable_slots_room_id_fkey;
ALTER TABLE timetable_slots DROP COLUMN id, DROP COLUMN assignment_id, DROP COLUMN teacher_id, DROP COLUMN created_at;
ALTER TABLE timetable_slots ALTER COLUMN subject_id SET NOT NULL,
  ADD CONSTRAINT timetable_slots_pkey PRIMARY KEY (timetable_id, class_id, day_of_week, period),
  ADD CONSTRAINT timetable_slots_check_1 CHECK (day_of_week BETWEEN 1 AND 6),
  ADD CONSTRAINT timetable_slots_check_2 CHECK (period BETWEEN 1 AND 10),
  ADD CONSTRAINT timetable_slots_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT timetable_slots_room_id_fkey FOREIGN KEY (room_id) REFERENCES rooms (id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE UNIQUE INDEX timetable_slots_room_uq ON timetable_slots (timetable_id, room_id, day_of_week, period) WHERE room_id IS NOT NULL;
CREATE INDEX timetable_slots_class_id_idx ON timetable_slots (class_id);
CREATE INDEX timetable_slots_subject_id_idx ON timetable_slots (subject_id);
CREATE INDEX timetable_slots_room_id_idx ON timetable_slots (room_id);

-- Tiết cố định theo khối.
DROP INDEX fixed_periods_grade_unique, fixed_periods_school_unique;
ALTER TABLE fixed_periods DROP CONSTRAINT fixed_periods_day_period_check;
ALTER TABLE fixed_periods ADD COLUMN grade_id bigint;
UPDATE fixed_periods f SET grade_id = g.id FROM grades g WHERE g.level = f.grade_level;
ALTER TABLE fixed_periods DROP COLUMN grade_level,
  ADD CONSTRAINT fixed_periods_grade_id_day_of_week_period_key UNIQUE NULLS NOT DISTINCT (grade_id, day_of_week, period),
  ADD CONSTRAINT fixed_periods_check_1 CHECK (day_of_week BETWEEN 1 AND 6),
  ADD CONSTRAINT fixed_periods_check_2 CHECK (period BETWEEN 1 AND 10),
  ADD CONSTRAINT fixed_periods_grade_id_fkey FOREIGN KEY (grade_id) REFERENCES grades (id) ON DELETE CASCADE ON UPDATE CASCADE;

-- Dạy thay: môn thay cho phân công; giáo viên gốc suy từ phân công; huỷ = có cancelled_at.
ALTER TABLE timetable_substitutions ADD COLUMN subject_id bigint;
UPDATE timetable_substitutions s SET subject_id = a.subject_id FROM teaching_assignments a WHERE a.id = s.assignment_id;
UPDATE timetable_substitutions SET cancelled_at = CASE WHEN status = 'CANCELLED' THEN coalesce(cancelled_at, created_at) END,
  cancelled_by = CASE WHEN status = 'CANCELLED' THEN coalesce(cancelled_by, created_by) END;
DROP INDEX timetable_substitutions_class_active, timetable_substitutions_teacher_active, timetable_substitutions_sub_date_status_idx;
ALTER TABLE timetable_substitutions DROP CONSTRAINT timetable_substitutions_not_self_check;
ALTER TABLE timetable_substitutions RENAME CONSTRAINT timetable_substitutions_period_check TO timetable_substitutions_check_1;
ALTER TABLE timetable_substitutions DROP COLUMN assignment_id, DROP COLUMN original_teacher_id, DROP COLUMN status,
  ALTER COLUMN subject_id SET NOT NULL,
  ADD CONSTRAINT timetable_substitutions_check_2 CHECK ((cancelled_at IS NULL) = (cancelled_by IS NULL)),
  ADD CONSTRAINT timetable_substitutions_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT timetable_substitutions_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES users (id) ON DELETE SET NULL ON UPDATE CASCADE;
DROP TYPE "SubstitutionStatus";
CREATE UNIQUE INDEX substitutions_class_uq ON timetable_substitutions (sub_date, period, class_id) WHERE cancelled_at IS NULL;
CREATE UNIQUE INDEX substitutions_teacher_uq ON timetable_substitutions (sub_date, period, substitute_teacher_id)
  WHERE cancelled_at IS NULL AND substitute_teacher_id IS NOT NULL;
CREATE INDEX timetable_substitutions_date_idx ON timetable_substitutions (sub_date);

-- Gợi ý xếp lịch: tham số thành cột, phân công chưa đủ tiết thành dòng.
CREATE TABLE timetable_suggestion_issues (
  suggestion_id bigint NOT NULL,
  seq smallint NOT NULL,
  class_id bigint NOT NULL,
  subject_id bigint NOT NULL,
  reason varchar(300) NOT NULL,
  CONSTRAINT timetable_suggestion_issues_pkey PRIMARY KEY (suggestion_id, seq),
  CONSTRAINT timetable_suggestion_issues_suggestion_id_fkey FOREIGN KEY (suggestion_id) REFERENCES timetable_suggestions (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT timetable_suggestion_issues_class_id_fkey FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT timetable_suggestion_issues_subject_id_fkey FOREIGN KEY (subject_id) REFERENCES subjects (id) ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO timetable_suggestion_issues (suggestion_id, seq, class_id, subject_id, reason)
SELECT s.id, row_number() OVER (PARTITION BY s.id ORDER BY u.n, r.n) - 1, a.class_id, a.subject_id,
       left('Thiếu ' || (u.v->>'missing') || ' tiết' || coalesce(': ' || r.v, ''), 300)
FROM timetable_suggestions s
CROSS JOIN LATERAL jsonb_array_elements(coalesce(s.result->'unplaced', '[]'::jsonb)) WITH ORDINALITY u(v, n)
JOIN teaching_assignments a ON a.id = (u.v->>'assignmentId')::bigint
LEFT JOIN LATERAL jsonb_array_elements_text(coalesce(u.v->'reasons', '[]'::jsonb)) WITH ORDINALITY r(v, n) ON true;
ALTER TABLE timetable_suggestions
  ADD COLUMN seed integer,
  ADD COLUMN max_seconds smallint DEFAULT 60 NOT NULL,
  ADD COLUMN max_per_day smallint DEFAULT 2 NOT NULL,
  ADD COLUMN w_gaps smallint DEFAULT 5 NOT NULL,
  ADD COLUMN w_max_per_day smallint DEFAULT 5 NOT NULL,
  ADD COLUMN w_same_day smallint DEFAULT 3 NOT NULL,
  ADD COLUMN w_double smallint DEFAULT 2 NOT NULL,
  ADD COLUMN w_balance smallint DEFAULT 1 NOT NULL,
  ADD COLUMN placed_count integer,
  ADD COLUMN penalty integer;
UPDATE timetable_suggestions SET
  seed = coalesce((params->>'seed')::integer, 1),
  max_seconds = least(greatest(coalesce((params->>'timeLimitSec')::integer, 60), 5), 600),
  max_per_day = coalesce((params->>'maxSameSubjectPerDay')::integer, 2),
  w_gaps = coalesce(round((params#>>'{weights,gaps}')::numeric), 5),
  w_max_per_day = coalesce(round((params#>>'{weights,maxPerDay}')::numeric), 5),
  w_same_day = coalesce(round((params#>>'{weights,sameDay}')::numeric), 3),
  w_double = coalesce(round((params#>>'{weights,double}')::numeric), 2),
  w_balance = coalesce(round((params#>>'{weights,balance}')::numeric), 1),
  placed_count = (result->>'placedPeriods')::integer,
  penalty = round((result->>'penalty')::numeric);
ALTER TABLE timetable_suggestions RENAME CONSTRAINT timetable_suggestions_progress_check TO timetable_suggestions_check_1;
ALTER TABLE timetable_suggestions DROP COLUMN params, DROP COLUMN result, ALTER COLUMN seed SET NOT NULL,
  ADD CONSTRAINT timetable_suggestions_check_2 CHECK (max_seconds BETWEEN 5 AND 600);

-- Thông báo tiết trống của lớp theo ngày.
CREATE TYPE class_notice_kind AS ENUM ('FREE', 'FILLED');
CREATE TABLE class_day_notices (
  class_id bigint NOT NULL,
  notice_date date NOT NULL,
  kind class_notice_kind NOT NULL,
  sent_at timestamptz DEFAULT now() NOT NULL,
  CONSTRAINT class_day_notices_pkey PRIMARY KEY (class_id, notice_date, kind),
  CONSTRAINT class_day_notices_class_id_fkey FOREIGN KEY (class_id) REFERENCES classes (id) ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO class_day_notices (class_id, notice_date, kind, sent_at)
  SELECT n.class_id, n.date, n.kind::class_notice_kind, n.sent_at FROM timetable_class_notices n JOIN classes c ON c.id = n.class_id;
DROP TABLE timetable_class_notices;

-- Giáo viên của tiết, kiểm trùng giờ và loại phòng, kiểm người dạy thay.
CREATE OR REPLACE FUNCTION teacher_of(p_class bigint, p_subject bigint, p_semester bigint) RETURNS bigint
LANGUAGE sql STABLE AS $$
  SELECT a.teacher_id FROM teaching_assignments a
  WHERE a.class_id = p_class AND a.subject_id = p_subject
    AND (a.semester_id = p_semester OR a.semester_id IS NULL)
  ORDER BY a.semester_id NULLS LAST
  LIMIT 1
$$;
COMMENT ON FUNCTION teacher_of(bigint, bigint, bigint) IS 'Giáo viên được phân công dạy môn ở lớp trong học kỳ';

CREATE OR REPLACE FUNCTION trg_slot_checks() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_sem bigint; v_teacher bigint; v_clash text; v_need bigint; v_kind bigint;
BEGIN
  SELECT semester_id INTO v_sem FROM timetables WHERE id = NEW.timetable_id;
  v_teacher := teacher_of(NEW.class_id, NEW.subject_id, v_sem);
  IF v_teacher IS NULL THEN
    RAISE EXCEPTION 'Môn % ở lớp % chưa có phân công giảng dạy trong học kỳ này', NEW.subject_id, NEW.class_id
      USING ERRCODE = 'foreign_key_violation';
  END IF;
  SELECT g.level || c.section INTO v_clash
  FROM timetable_slots s JOIN classes c ON c.id = s.class_id JOIN grades g ON g.id = c.grade_id
  WHERE s.timetable_id = NEW.timetable_id AND s.day_of_week = NEW.day_of_week AND s.period = NEW.period
    AND s.class_id <> NEW.class_id AND teacher_of(s.class_id, s.subject_id, v_sem) = v_teacher
  LIMIT 1;
  IF v_clash IS NOT NULL THEN
    RAISE EXCEPTION 'Giáo viên % đã dạy lớp % ở thứ %, tiết %', v_teacher, v_clash, NEW.day_of_week + 1, NEW.period
      USING ERRCODE = 'unique_violation';
  END IF;
  SELECT room_kind_id INTO v_need FROM subjects WHERE id = NEW.subject_id;
  IF NEW.room_id IS NOT NULL THEN
    SELECT room_kind_id INTO v_kind FROM rooms WHERE id = NEW.room_id;
    IF v_need IS NOT NULL AND v_need <> v_kind THEN
      RAISE EXCEPTION 'Phòng không đúng loại phòng mà môn học yêu cầu' USING ERRCODE = 'check_violation';
    END IF;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER timetable_slots_checks BEFORE INSERT OR UPDATE ON timetable_slots
  FOR EACH ROW EXECUTE FUNCTION trg_slot_checks();

CREATE OR REPLACE FUNCTION trg_substitution_checks() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE v_sem bigint;
BEGIN
  IF NEW.substitute_teacher_id IS NULL OR NEW.cancelled_at IS NOT NULL THEN RETURN NEW; END IF;
  IF EXISTS (SELECT 1 FROM teacher_absences a
             WHERE a.teacher_id = NEW.substitute_teacher_id AND a.cancelled_at IS NULL AND a.session = 'FULL_DAY'
               AND NEW.sub_date BETWEEN a.from_date AND a.to_date) THEN
    RAISE EXCEPTION 'Giáo viên dạy thay đang trong thời gian nghỉ' USING ERRCODE = 'check_violation';
  END IF;
  SELECT s.id INTO v_sem FROM semesters s
  JOIN classes c ON c.school_year_id = s.school_year_id
  WHERE c.id = NEW.class_id AND NEW.sub_date BETWEEN s.start_date AND s.end_date;
  IF v_sem IS NULL THEN
    RAISE EXCEPTION 'Ngày dạy thay không thuộc học kỳ nào của năm học' USING ERRCODE = 'check_violation';
  END IF;
  IF teacher_of(NEW.class_id, NEW.subject_id, v_sem) = NEW.substitute_teacher_id THEN
    RAISE EXCEPTION 'Người dạy thay trùng với giáo viên của tiết' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER timetable_substitutions_checks BEFORE INSERT OR UPDATE ON timetable_substitutions
  FOR EACH ROW EXECUTE FUNCTION trg_substitution_checks();
