-- Mỗi việc luôn có người nhận đầu tiên trong task_assignees, kể cả việc tạo bằng đường cũ (seed, chèn thẳng tasks):
-- trigger thêm dòng cho tasks.assignee_id ngay khi chèn; service thêm những người nhận còn lại.
CREATE FUNCTION tasks_first_assignee() RETURNS trigger AS $$
BEGIN
  INSERT INTO "task_assignees" ("task_id", "user_id", "status", "completed_at")
  VALUES (
    NEW."id",
    NEW."assignee_id",
    CASE NEW."status" WHEN 'DONE' THEN 'DONE'::"TaskAssigneeStatus" WHEN 'IN_PROGRESS' THEN 'IN_PROGRESS'::"TaskAssigneeStatus" ELSE 'TODO'::"TaskAssigneeStatus" END,
    NEW."completed_at"
  )
  ON CONFLICT ("task_id", "user_id") DO NOTHING;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;

CREATE TRIGGER tasks_first_assignee AFTER INSERT ON "tasks" FOR EACH ROW EXECUTE FUNCTION tasks_first_assignee();
