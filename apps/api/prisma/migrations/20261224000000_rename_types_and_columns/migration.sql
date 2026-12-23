-- Tên kiểu enum theo snake_case như mọi tên khác.
ALTER TYPE "AbsenceSession" RENAME TO "absence_session";
ALTER TYPE "AgentFeedbackRating" RENAME TO "feedback_rating";
ALTER TYPE "AgentFeedbackReason" RENAME TO "feedback_reason";
ALTER TYPE "AgentPlanStepStatus" RENAME TO "plan_step_status";
ALTER TYPE "AgentPreferenceKind" RENAME TO "agent_pref_kind";
ALTER TYPE "AgentRoutineFrequency" RENAME TO "routine_frequency";
ALTER TYPE "AssessmentType" RENAME TO "assessment_type";
ALTER TYPE "Audience" RENAME TO "audience";
ALTER TYPE "BackupStatus" RENAME TO "backup_status";
ALTER TYPE "ClassSessions" RENAME TO "class_sessions";
ALTER TYPE "ContactStatus" RENAME TO "contact_status";
ALTER TYPE "EnrollmentStatus" RENAME TO "enrollment_status";
ALTER TYPE "FixedPeriodKind" RENAME TO "fixed_period_kind";
ALTER TYPE "Gender" RENAME TO "gender";
ALTER TYPE "GradingType" RENAME TO "grading_type";
ALTER TYPE "HealthStatus" RENAME TO "health_status";
ALTER TYPE "LibraryAnswerKey" RENAME TO "library_answer_key";
ALTER TYPE "LibraryAudience" RENAME TO "library_audience";
ALTER TYPE "LibraryCandidateStatus" RENAME TO "library_candidate_status";
ALTER TYPE "LibraryCandidateType" RENAME TO "library_candidate_type";
ALTER TYPE "LibraryHiddenReason" RENAME TO "library_hidden_reason";
ALTER TYPE "LibraryIndexStatus" RENAME TO "library_index_status";
ALTER TYPE "LibraryKind" RENAME TO "library_kind";
ALTER TYPE "LibraryOrigin" RENAME TO "library_origin";
ALTER TYPE "LibraryReportReason" RENAME TO "library_report_reason";
ALTER TYPE "LibraryScoutRunEnd" RENAME TO "scout_run_end";
ALTER TYPE "LibraryScoutRunStatus" RENAME TO "scout_run_status";
ALTER TYPE "LibraryScoutTrigger" RENAME TO "scout_trigger";
ALTER TYPE "LibrarySource" RENAME TO "library_provenance";
ALTER TYPE "LibrarySourceKind" RENAME TO "library_source_kind";
ALTER TYPE "LibraryStatus" RENAME TO "library_status";
ALTER TYPE "LibraryStoreLevel" RENAME TO "library_store_level";
ALTER TYPE "MediaStatus" RENAME TO "file_status";
ALTER TYPE "PostSource" RENAME TO "post_source";
ALTER TYPE "PostStatus" RENAME TO "post_status";
ALTER TYPE "QuizStatus" RENAME TO "quiz_status";
ALTER TYPE "ReportPeriodKind" RENAME TO "report_period_kind";
ALTER TYPE "ReportRelation" RENAME TO "report_relation";
ALTER TYPE "ResultLevel" RENAME TO "result_level";
ALTER TYPE "ScoreAdjustmentStatus" RENAME TO "request_status";
ALTER TYPE "ScoreStatus" RENAME TO "score_status";
ALTER TYPE "ScoreVerdict" RENAME TO "score_verdict";
ALTER TYPE "SocialAccountStatus" RENAME TO "social_account_status";
ALTER TYPE "SocialChannel" RENAME TO "social_channel";
ALTER TYPE "SocialOccasionCalendar" RENAME TO "occasion_calendar";
ALTER TYPE "SocialStatus" RENAME TO "social_status";
ALTER TYPE "SocialSuggestionStage" RENAME TO "suggestion_stage";
ALTER TYPE "SocialSuggestionStatus" RENAME TO "suggestion_status";
ALTER TYPE "SocialTargetMode" RENAME TO "social_publish_mode";
ALTER TYPE "StudentTitle" RENAME TO "student_title";
ALTER TYPE "SystemErrorSource" RENAME TO "error_source";
ALTER TYPE "TaskAssigneeStatus" RENAME TO "assignee_status";
ALTER TYPE "TaskPriority" RENAME TO "task_priority";
ALTER TYPE "TimetableStatus" RENAME TO "timetable_status";
ALTER TYPE "TimetableSuggestionStatus" RENAME TO "job_status";
ALTER TYPE "UserStatus" RENAME TO "user_status";
ALTER TYPE "YearOutcome" RENAME TO "year_outcome";
ALTER TYPE "AgentActionStatus" RENAME TO "agent_action_status";
ALTER TYPE "MediaKind" RENAME TO "media_kind";
-- Trạng thái tệp dùng chung một kiểu.
ALTER TABLE "private_files" ALTER COLUMN "status" DROP DEFAULT, ALTER COLUMN "status" TYPE "file_status" USING "status"::text::"file_status", ALTER COLUMN "status" SET DEFAULT 'PENDING';
DROP TYPE "PrivateFileStatus";

-- Số đếm nhỏ dùng smallint.
ALTER TABLE "agent_action_steps" ALTER COLUMN "position" TYPE smallint;
ALTER TABLE "agent_routines" ALTER COLUMN "fail_count" TYPE smallint;
ALTER TABLE "announcement_attachments" ALTER COLUMN "position" TYPE smallint;
ALTER TABLE "class_period_quotas" ALTER COLUMN "periods_per_week" TYPE smallint;
ALTER TABLE "conduct_history" ALTER COLUMN "new_absences_excused" TYPE smallint, ALTER COLUMN "new_absences_unexcused" TYPE smallint, ALTER COLUMN "old_absences_excused" TYPE smallint, ALTER COLUMN "old_absences_unexcused" TYPE smallint;
ALTER TABLE "conduct_ratings" ALTER COLUMN "absences_excused" TYPE smallint, ALTER COLUMN "absences_unexcused" TYPE smallint;
ALTER TABLE "email_deliveries" ALTER COLUMN "attempts" TYPE smallint;
ALTER TABLE "fixed_periods" ALTER COLUMN "period" TYPE smallint;
ALTER TABLE "grades" ALTER COLUMN "level" TYPE smallint;
ALTER TABLE "library_candidates" ALTER COLUMN "age_score" TYPE smallint, ALTER COLUMN "dropped_points" TYPE smallint, ALTER COLUMN "exam_year" TYPE smallint, ALTER COLUMN "publish_year" TYPE smallint;
ALTER TABLE "library_items" ALTER COLUMN "link_fail_count" TYPE smallint, ALTER COLUMN "publish_year" TYPE smallint;
ALTER TABLE "library_scout_runs" ALTER COLUMN "rejected_by_rules" TYPE smallint, ALTER COLUMN "requested" TYPE smallint, ALTER COLUMN "sources_failed" TYPE smallint, ALTER COLUMN "sources_used" TYPE smallint, ALTER COLUMN "turns" TYPE smallint;
ALTER TABLE "library_sources" ALTER COLUMN "fail_streak" TYPE smallint;
ALTER TABLE "post_attachments" ALTER COLUMN "sort_order" TYPE smallint;
ALTER TABLE "quiz_options" ALTER COLUMN "position" TYPE smallint;
ALTER TABLE "quiz_questions" ALTER COLUMN "position" TYPE smallint;
ALTER TABLE "quizzes" ALTER COLUMN "duration_minutes" TYPE smallint, ALTER COLUMN "max_attempts" TYPE smallint;
ALTER TABLE "school_profile" ALTER COLUMN "founded_year" TYPE smallint, ALTER COLUMN "id" TYPE smallint;
ALTER TABLE "social_post_media" ALTER COLUMN "position" TYPE smallint;
ALTER TABLE "social_post_targets" ALTER COLUMN "attempts" TYPE smallint;
ALTER TABLE "subject_period_quotas" ALTER COLUMN "periods_per_week" TYPE smallint;
ALTER TABLE "system_errors" ALTER COLUMN "status_code" TYPE smallint;
ALTER TABLE "task_submission_files" ALTER COLUMN "position" TYPE smallint;
ALTER TABLE "teacher_profiles" ALTER COLUMN "weekly_quota" TYPE smallint;
ALTER TABLE "teacher_unavailability" ALTER COLUMN "period" TYPE smallint;
ALTER TABLE "teaching_assignments" ALTER COLUMN "periods_per_week" TYPE smallint;
ALTER TABLE "timetable_slots" ALTER COLUMN "period" TYPE smallint;
ALTER TABLE "timetable_substitutions" ALTER COLUMN "period" TYPE smallint;
ALTER TABLE "timetable_suggestions" ALTER COLUMN "progress" TYPE smallint;

-- Tên cột nói rõ nghĩa, không trùng từ khoá.
ALTER TABLE "fixed_periods" RENAME COLUMN "day" TO "day_of_week";
ALTER TABLE "teacher_unavailability" RENAME COLUMN "day" TO "day_of_week";
ALTER TABLE "timetable_slots" RENAME COLUMN "day" TO "day_of_week";
ALTER TABLE "timetable_substitutions" RENAME COLUMN "date" TO "sub_date";
ALTER TABLE "library_views" RENAME COLUMN "day" TO "view_date";
ALTER TABLE "library_views" RENAME COLUMN "count" TO "view_count";
ALTER TABLE "library_item_chunks" RENAME COLUMN "library_item_id" TO "item_id";
ALTER TABLE "library_item_chunks" RENAME COLUMN "text" TO "content";
ALTER TABLE "library_items" RENAME COLUMN "source" TO "provenance";
ALTER TABLE "system_alerts" RENAME COLUMN "key" TO "alert_key";
ALTER TABLE "system_errors" RENAME COLUMN "count" TO "occurrences";
ALTER TABLE "event_reminders" RENAME COLUMN "offset_min" TO "offset_minutes";
ALTER TABLE "score_deadlines" RENAME COLUMN "type" TO "assessment_type";
ALTER TABLE "social_post_targets" RENAME COLUMN "text" TO "body";
ALTER TABLE "library_scout_runs" RENAME COLUMN "type" TO "candidate_type";
ALTER TABLE "library_scout_runs" RENAME COLUMN "count" TO "run_count";
ALTER TABLE "private_files" RENAME COLUMN "key" TO "storage_key";
ALTER TABLE "timetable_suggestions" RENAME COLUMN "base_version_id" TO "base_timetable_id";
ALTER TABLE "timetable_suggestions" RENAME COLUMN "result_version_id" TO "result_timetable_id";
ALTER TABLE "library_scout_runs" ALTER COLUMN "run_count" TYPE smallint;
ALTER TABLE "fixed_periods" ALTER COLUMN "day_of_week" TYPE smallint;
ALTER TABLE "teacher_unavailability" ALTER COLUMN "day_of_week" TYPE smallint;
ALTER TABLE "timetable_slots" ALTER COLUMN "day_of_week" TYPE smallint;

-- Bảng đã có khoá tự nhiên: bỏ cột id tự tăng, dùng chính khoá đó làm khoá chính.
ALTER TABLE "post_attachments" DROP COLUMN "id", ADD CONSTRAINT "post_attachments_pkey" PRIMARY KEY ("post_id", "media_id");
ALTER TABLE "agent_action_steps" DROP COLUMN "id", ADD CONSTRAINT "agent_action_steps_pkey" PRIMARY KEY ("action_id", "position");
ALTER TABLE "agent_preferences" DROP COLUMN "id", ADD CONSTRAINT "agent_preferences_pkey" PRIMARY KEY ("user_id", "kind");
ALTER TABLE "subject_period_quotas" DROP COLUMN "id", ADD CONSTRAINT "subject_period_quotas_pkey" PRIMARY KEY ("school_year_id", "grade_id", "subject_id");
ALTER TABLE "class_period_quotas" DROP COLUMN "id", ADD CONSTRAINT "class_period_quotas_pkey" PRIMARY KEY ("class_id", "subject_id");
ALTER TABLE "teacher_unavailability" DROP COLUMN "id", ADD CONSTRAINT "teacher_unavailability_pkey" PRIMARY KEY ("teacher_id", "day_of_week", "period");
ALTER TABLE "assessment_classes" DROP COLUMN "id", ADD CONSTRAINT "assessment_classes_pkey" PRIMARY KEY ("assessment_id", "class_id");
ALTER TABLE "scores" DROP COLUMN "id", ADD CONSTRAINT "scores_pkey" PRIMARY KEY ("assessment_id", "student_id");
ALTER TABLE "score_deadlines" DROP COLUMN "id", ADD CONSTRAINT "score_deadlines_pkey" PRIMARY KEY ("semester_id", "assessment_type");
ALTER TABLE "conduct_ratings" DROP COLUMN "id", ADD CONSTRAINT "conduct_ratings_pkey" PRIMARY KEY ("student_id", "semester_id");
ALTER TABLE "event_reminders" DROP COLUMN "id", ADD CONSTRAINT "event_reminders_pkey" PRIMARY KEY ("event_id", "user_id", "offset_minutes", "start_at");
ALTER TABLE "social_post_media" DROP COLUMN "id", ADD CONSTRAINT "social_post_media_pkey" PRIMARY KEY ("social_post_id", "position");
ALTER TABLE "social_post_targets" DROP COLUMN "id", ADD CONSTRAINT "social_post_targets_pkey" PRIMARY KEY ("social_post_id", "channel");

-- Hàm trigger khai báo biến theo tên kiểu cũ: định nghĩa lại.
CREATE OR REPLACE FUNCTION scores_match_grading_type() RETURNS trigger AS $$
DECLARE
  kind grading_type;
BEGIN
  IF NEW."status" <> 'GRADED' THEN
    RETURN NEW;
  END IF;
  SELECT s."grading_type" INTO kind
    FROM "assessments" a JOIN "subjects" s ON s."id" = a."subject_id"
   WHERE a."id" = NEW."assessment_id";
  IF kind = 'SCORE' AND NEW."value" IS NULL THEN
    RAISE EXCEPTION 'Môn tính điểm phải có điểm số' USING ERRCODE = 'check_violation';
  END IF;
  IF kind = 'COMMENT' AND NEW."verdict" IS NULL THEN
    RAISE EXCEPTION 'Môn đánh giá bằng nhận xét phải ghi Đạt hoặc Chưa đạt' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE OR REPLACE FUNCTION tasks_first_assignee() RETURNS trigger AS $$
BEGIN
  INSERT INTO "task_assignees" ("task_id", "user_id", "status", "completed_at")
  VALUES (
    NEW."id",
    NEW."assignee_id",
    CASE NEW."status" WHEN 'DONE' THEN 'DONE'::assignee_status WHEN 'IN_PROGRESS' THEN 'IN_PROGRESS'::assignee_status ELSE 'TODO'::assignee_status END,
    NEW."completed_at"
  )
  ON CONFLICT ("task_id", "user_id") DO NOTHING;
  RETURN NEW;
END
$$ LANGUAGE plpgsql;
DROP INDEX "agent_action_steps_action_id_position_key";
DROP INDEX "agent_preferences_user_id_kind_key";
DROP INDEX "assessment_classes_assessment_id_class_id_key";
DROP INDEX "class_period_quotas_class_id_subject_id_key";
DROP INDEX "conduct_ratings_student_id_semester_id_key";
DROP INDEX "event_reminders_event_id_user_id_offset_min_start_at_key";
DROP INDEX "post_attachments_post_id_media_id_key";
DROP INDEX "score_deadlines_semester_id_type_key";
DROP INDEX "scores_assessment_id_student_id_key";
DROP INDEX "social_post_media_social_post_id_position_key";
DROP INDEX "social_post_targets_social_post_id_channel_key";
DROP INDEX "subject_period_quotas_school_year_id_grade_id_subject_id_key";
DROP INDEX "teacher_unavailability_teacher_id_day_period_key";
ALTER TABLE "library_item_chunks" RENAME CONSTRAINT "library_item_chunks_library_item_id_fkey" TO "library_item_chunks_item_id_fkey";
ALTER TABLE "timetable_suggestions" RENAME CONSTRAINT "timetable_suggestions_base_version_id_fkey" TO "timetable_suggestions_base_timetable_id_fkey";
ALTER TABLE "timetable_suggestions" RENAME CONSTRAINT "timetable_suggestions_result_version_id_fkey" TO "timetable_suggestions_result_timetable_id_fkey";
ALTER INDEX "library_item_chunks_library_item_id_page_idx" RENAME TO "library_item_chunks_item_id_page_idx";
ALTER INDEX "library_item_chunks_library_item_id_seq_key" RENAME TO "library_item_chunks_item_id_seq_key";
ALTER INDEX "library_views_day_idx" RENAME TO "library_views_view_date_idx";
ALTER INDEX "private_files_key_key" RENAME TO "private_files_storage_key_key";
ALTER INDEX "timetable_substitutions_date_status_idx" RENAME TO "timetable_substitutions_sub_date_status_idx";
ALTER INDEX "timetable_substitutions_substitute_teacher_id_date_idx" RENAME TO "timetable_substitutions_substitute_teacher_id_sub_date_idx";

-- Danh mục vai trò, quyền rất nhỏ: khoá smallint.
ALTER TABLE "role_permissions" DROP CONSTRAINT "role_permissions_role_id_fkey", DROP CONSTRAINT "role_permissions_permission_id_fkey";
ALTER TABLE "user_roles" DROP CONSTRAINT "user_roles_role_id_fkey";
ALTER TABLE "roles" ALTER COLUMN "id" TYPE smallint, ALTER COLUMN "code" TYPE varchar(30);
ALTER TABLE "permissions" ALTER COLUMN "id" TYPE smallint, ALTER COLUMN "code" TYPE varchar(60);
ALTER TABLE "role_permissions" ALTER COLUMN "role_id" TYPE smallint, ALTER COLUMN "permission_id" TYPE smallint;
ALTER TABLE "user_roles" ALTER COLUMN "role_id" TYPE smallint;
ALTER TABLE "role_permissions"
  ADD CONSTRAINT "role_permissions_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_role_id_fkey" FOREIGN KEY ("role_id") REFERENCES "roles"("id") ON DELETE CASCADE ON UPDATE CASCADE;
