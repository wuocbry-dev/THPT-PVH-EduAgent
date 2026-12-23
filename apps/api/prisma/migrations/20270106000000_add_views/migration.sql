-- Khung nhìn cho thuộc tính suy diễn (tên lớp, sĩ số, trạng thái chung của việc, ĐTB môn…): không lưu trong bảng để không lệch nhau.

-- Học kỳ có tên hiển thị
CREATE VIEW v_semesters AS
SELECT s.*, 'Học kỳ ' || CASE s.number WHEN 1 THEN 'I' ELSE 'II' END AS name, y.name AS school_year_name, y.is_current
FROM semesters s JOIN school_years y ON y.id = s.school_year_id;

-- Lớp có tên đầy đủ, khối, năm học, chủ nhiệm, sĩ số đang học
CREATE VIEW v_classes AS
SELECT c.id, c.school_year_id, y.name AS school_year_name, y.is_current, c.grade_id, g.level AS grade_level,
       g.level || c.section AS name, c.section, c.combination_id, sc.name AS combination_name, c.sessions,
       c.homeroom_teacher_id, u.full_name AS homeroom_teacher_name,
       (SELECT count(*) FROM class_enrollments e WHERE e.class_id = c.id AND e.status = 'STUDYING') AS student_count
FROM classes c
JOIN school_years y ON y.id = c.school_year_id
JOIN grades g ON g.id = c.grade_id
LEFT JOIN subject_combinations sc ON sc.id = c.combination_id
LEFT JOIN users u ON u.id = c.homeroom_teacher_id;

-- Học sinh kèm lớp của năm học hiện hành
CREATE VIEW v_students AS
SELECT sp.user_id AS student_id, sp.student_code, u.full_name, sp.birth_date, sp.gender, u.status AS account_status,
       vc.id AS class_id, vc.name AS class_name, e.status AS enrollment_status
FROM student_profiles sp
JOIN users u ON u.id = sp.user_id
LEFT JOIN class_enrollments e ON e.student_id = sp.user_id
       AND e.class_id IN (SELECT id FROM classes WHERE school_year_id = (SELECT id FROM school_years WHERE is_current))
LEFT JOIN v_classes vc ON vc.id = e.class_id;

-- Tệp công khai: URL dựng từ khóa object, nhóm tệp từ kiểu MIME
CREATE VIEW v_media AS
SELECT m.*, ft.kind, ft.extension, '/uploads/' || m.storage_key AS url
FROM media m JOIN file_types ft ON ft.mime_type = m.mime_type;

-- Tiết thời khóa biểu kèm giáo viên (suy ra từ phân công)
CREATE VIEW v_timetable_slots AS
SELECT s.*, t.semester_id, t.status AS timetable_status, t.effective_date,
       teacher_of(s.class_id, s.subject_id, t.semester_id) AS teacher_id
FROM timetable_slots s JOIN timetables t ON t.id = s.timetable_id;

-- Dạy thay kèm giáo viên gốc
CREATE VIEW v_substitutions AS
SELECT d.*, (d.cancelled_at IS NULL) AS is_active,
       teacher_of(d.class_id, d.subject_id,
                  (SELECT s.id FROM semesters s JOIN classes c ON c.school_year_id = s.school_year_id
                   WHERE c.id = d.class_id AND d.sub_date BETWEEN s.start_date AND s.end_date)) AS original_teacher_id
FROM timetable_substitutions d;

-- Đợt kiểm tra có trạng thái (hủy ⇔ cancelled_at)
CREATE VIEW v_assessments AS
SELECT a.*, CASE WHEN a.cancelled_at IS NULL THEN 'ACTIVE' ELSE 'CANCELLED' END AS status,
       coalesce(a.entry_deadline, d.deadline) AS effective_deadline,
       (l.semester_id IS NOT NULL) AS semester_locked
FROM assessments a
LEFT JOIN score_deadlines d ON d.semester_id = a.semester_id AND d.assessment_type = a.type
LEFT JOIN score_locks l ON l.semester_id = a.semester_id;

-- Lịch sử điểm có hành động suy ra từ trạng thái cũ/mới
CREATE VIEW v_score_history AS
SELECT h.*, CASE WHEN h.old_status IS NULL THEN 'CREATE' WHEN h.new_status IS NULL THEN 'DELETE' ELSE 'UPDATE' END AS action
FROM score_history h;

-- Điểm trung bình môn theo học kỳ (Thông tư 22: ĐTB = (ΣTX + 2·GK + 3·CK) / (số TX + 5)),
-- chỉ dùng điểm đã công bố của đợt chưa hủy; hệ số lấy theo quy chế áp dụng mới nhất.
CREATE VIEW v_subject_averages AS
WITH p AS (
  SELECT * FROM grading_policies ORDER BY effective_from DESC LIMIT 1
), s AS (
  SELECT sc.student_id, a.semester_id, a.subject_id, a.type, sc.value
  FROM scores sc
  JOIN assessments a ON a.id = sc.assessment_id AND a.cancelled_at IS NULL
  JOIN assessment_classes ac ON ac.assessment_id = sc.assessment_id AND ac.class_id = sc.class_id AND ac.published_at IS NOT NULL
  WHERE sc.status = 'GRADED' AND sc.value IS NOT NULL
)
SELECT s.student_id, s.semester_id, s.subject_id,
       count(*) FILTER (WHERE s.type = 'THUONG_XUYEN') AS regular_count,
       CASE WHEN count(*) FILTER (WHERE s.type = 'GIUA_KY') > 0 AND count(*) FILTER (WHERE s.type = 'CUOI_KY') > 0 THEN
         round((coalesce(sum(s.value) FILTER (WHERE s.type = 'THUONG_XUYEN'), 0) * p.regular_weight
                + max(s.value) FILTER (WHERE s.type = 'GIUA_KY') * p.mid_weight
                + max(s.value) FILTER (WHERE s.type = 'CUOI_KY') * p.final_weight)
               / (count(*) FILTER (WHERE s.type = 'THUONG_XUYEN') * p.regular_weight + p.mid_weight + p.final_weight), 1)
       END AS average
FROM s CROSS JOIN p
GROUP BY s.student_id, s.semester_id, s.subject_id, p.regular_weight, p.mid_weight, p.final_weight;

-- Kết quả tổng kết hiện hành (phiên bản lớn nhất) và kết quả ban đầu (phiên bản 1)
CREATE VIEW v_term_results_current AS
SELECT r.*, v.version, v.learning, v.conduct, v.absences, v.outcome, v.title, v.summer_result,
       first_v.outcome AS initial_outcome
FROM term_results r
JOIN LATERAL (SELECT * FROM term_result_versions x WHERE x.term_result_id = r.id ORDER BY x.version DESC LIMIT 1) v ON true
JOIN term_result_versions first_v ON first_v.term_result_id = r.id AND first_v.version = 1;

-- Phiếu liên lạc: phiên bản mới nhất và trạng thái xác nhận
CREATE VIEW v_report_cards_current AS
SELECT c.id AS card_id, c.period_id, c.student_id, c.class_id, v.version, v.sent_at,
       a.relation AS acked_relation, a.acked_at
FROM report_cards c
JOIN LATERAL (SELECT * FROM report_card_versions x WHERE x.card_id = c.id ORDER BY x.version DESC LIMIT 1) v ON true
LEFT JOIN report_acks a ON a.card_id = c.id AND a.version = v.version;

-- Công việc: trạng thái chung suy ra từ người nhận còn tính (chưa gỡ, tài khoản đang hoạt động) và hạn chót
CREATE VIEW v_tasks AS
SELECT t.*, agg.assignee_count, agg.done_count,
       CASE
         WHEN agg.assignee_count > 0 AND agg.done_count = agg.assignee_count THEN 'DONE'
         WHEN t.due_at < now() THEN 'OVERDUE'
         WHEN agg.started_count > 0 THEN 'IN_PROGRESS'
         ELSE 'TODO'
       END AS status,
       CASE WHEN agg.assignee_count > 0 AND agg.done_count = agg.assignee_count THEN agg.last_done END AS completed_at
FROM tasks t
CROSS JOIN LATERAL (
  SELECT count(*) AS assignee_count,
         count(*) FILTER (WHERE a.status = 'DONE') AS done_count,
         count(*) FILTER (WHERE a.status <> 'TODO') AS started_count,
         max(a.completed_at) AS last_done
  FROM task_assignees a JOIN users u ON u.id = a.user_id
  WHERE a.task_id = t.id AND a.removed_at IS NULL AND u.status = 'ACTIVE'
) agg;

-- Lần làm trắc nghiệm: số câu đúng, điểm thang 10 (câu nhiều đáp án phải chọn đúng hết)
CREATE VIEW v_quiz_attempt_results AS
WITH per_q AS (
  SELECT aq.attempt_id, aq.question_id,
         bool_and((ao.selected_at IS NOT NULL) = o.is_correct) AS correct
  FROM quiz_attempt_questions aq
  JOIN quiz_options o ON o.question_id = aq.question_id
  LEFT JOIN quiz_attempt_options ao ON ao.attempt_id = aq.attempt_id AND ao.option_id = o.id
  GROUP BY aq.attempt_id, aq.question_id
)
SELECT at.id AS attempt_id, at.quiz_id, at.student_id, at.submitted_at,
       count(per_q.question_id) AS total_count,
       count(*) FILTER (WHERE per_q.correct) AS correct_count,
       round(10.0 * count(*) FILTER (WHERE per_q.correct) / nullif(count(per_q.question_id), 0), 2) AS score
FROM quiz_attempts at LEFT JOIN per_q ON per_q.attempt_id = at.id
GROUP BY at.id;

-- Tài liệu thư viện có tổng lượt xem
CREATE VIEW v_library_items AS
SELECT i.*, coalesce((SELECT sum(v.view_count) FROM library_views v WHERE v.item_id = i.id), 0) AS view_count
FROM library_items i;

-- Quyền thực tế của người dùng (hợp quyền của các vai trò)
CREATE VIEW v_user_permissions AS
SELECT DISTINCT ur.user_id, p.code AS permission
FROM user_roles ur JOIN role_permissions rp ON rp.role_id = ur.role_id JOIN permissions p ON p.id = rp.permission_id;

-- Bài mạng xã hội có loại nguồn suy ra từ khóa ngoại
CREATE VIEW v_social_posts AS
SELECT sp.*, CASE WHEN sp.post_id IS NOT NULL THEN 'POST' WHEN sp.event_id IS NOT NULL THEN 'EVENT' ELSE 'FREE' END AS source_kind
FROM social_posts sp;
