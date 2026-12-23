-- Khoá ngoại của học sinh và giáo viên trỏ tới hồ sơ (student_profiles, teacher_profiles) thay cho users: người không có hồ sơ thì
-- không xếp lớp, phân công, chủ nhiệm hay có điểm được. Điểm chỉ nhập cho lớp áp dụng của đợt kiểm tra (khoá ngoại kép).

-- Dữ liệu cũ còn tham chiếu tới tài khoản chưa có hồ sơ thì bổ sung hồ sơ (mã tạm theo mã tài khoản).
INSERT INTO "teacher_profiles" ("user_id", "teacher_code")
SELECT x."id", 'GV-' || x."id" FROM (
  SELECT "homeroom_teacher_id" AS "id" FROM "classes" UNION SELECT "teacher_id" FROM "teaching_assignments"
  UNION SELECT "teacher_id" FROM "teacher_unavailability" UNION SELECT "teacher_id" FROM "teacher_absences"
  UNION SELECT "substitute_teacher_id" FROM "timetable_substitutions") x
WHERE x."id" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "teacher_profiles" p WHERE p."user_id" = x."id");
INSERT INTO "student_profiles" ("user_id", "student_code")
SELECT x."id", 'HS-' || x."id" FROM (
  SELECT "student_id" AS "id" FROM "class_enrollments" UNION SELECT "student_id" FROM "class_transfers" UNION SELECT "student_id" FROM "scores"
  UNION SELECT "student_id" FROM "score_history" UNION SELECT "student_id" FROM "score_adjustments" UNION SELECT "student_id" FROM "conduct_ratings"
  UNION SELECT "student_id" FROM "conduct_history" UNION SELECT "student_id" FROM "term_results" UNION SELECT "student_id" FROM "quiz_attempts"
  UNION SELECT "student_id" FROM "report_cards") x
WHERE NOT EXISTS (SELECT 1 FROM "student_profiles" p WHERE p."user_id" = x."id");
INSERT INTO "assessment_classes" ("assessment_id", "class_id")
SELECT DISTINCT s."assessment_id", s."class_id" FROM "scores" s
WHERE NOT EXISTS (SELECT 1 FROM "assessment_classes" a WHERE a."assessment_id" = s."assessment_id" AND a."class_id" = s."class_id");

-- DropForeignKey
ALTER TABLE "class_enrollments" DROP CONSTRAINT "class_enrollments_student_id_fkey";

-- DropForeignKey
ALTER TABLE "class_transfers" DROP CONSTRAINT "class_transfers_student_id_fkey";

-- DropForeignKey
ALTER TABLE "classes" DROP CONSTRAINT "classes_homeroom_teacher_id_fkey";

-- DropForeignKey
ALTER TABLE "conduct_history" DROP CONSTRAINT "conduct_history_student_id_fkey";

-- DropForeignKey
ALTER TABLE "conduct_ratings" DROP CONSTRAINT "conduct_ratings_student_id_fkey";

-- DropForeignKey
ALTER TABLE "quiz_attempts" DROP CONSTRAINT "quiz_attempts_student_id_fkey";

-- DropForeignKey
ALTER TABLE "report_cards" DROP CONSTRAINT "report_cards_student_id_fkey";

-- DropForeignKey
ALTER TABLE "score_adjustments" DROP CONSTRAINT "score_adjustments_student_id_fkey";

-- DropForeignKey
ALTER TABLE "score_history" DROP CONSTRAINT "score_history_student_id_fkey";

-- DropForeignKey
ALTER TABLE "scores" DROP CONSTRAINT "scores_class_id_fkey";

-- DropForeignKey
ALTER TABLE "scores" DROP CONSTRAINT "scores_student_id_fkey";

-- DropForeignKey
ALTER TABLE "teacher_absences" DROP CONSTRAINT "teacher_absences_teacher_id_fkey";

-- DropForeignKey
ALTER TABLE "teacher_unavailability" DROP CONSTRAINT "teacher_unavailability_teacher_id_fkey";

-- DropForeignKey
ALTER TABLE "teaching_assignments" DROP CONSTRAINT "teaching_assignments_teacher_id_fkey";

-- DropForeignKey
ALTER TABLE "term_results" DROP CONSTRAINT "term_results_student_id_fkey";

-- DropForeignKey
ALTER TABLE "timetable_substitutions" DROP CONSTRAINT "timetable_substitutions_substitute_teacher_id_fkey";

-- AddForeignKey
ALTER TABLE "classes" ADD CONSTRAINT "classes_homeroom_teacher_id_fkey" FOREIGN KEY ("homeroom_teacher_id") REFERENCES "teacher_profiles"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "class_transfers" ADD CONSTRAINT "class_transfers_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teaching_assignments" ADD CONSTRAINT "teaching_assignments_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "teacher_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_unavailability" ADD CONSTRAINT "teacher_unavailability_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "teacher_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_absences" ADD CONSTRAINT "teacher_absences_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "teacher_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_substitutions" ADD CONSTRAINT "timetable_substitutions_substitute_teacher_id_fkey" FOREIGN KEY ("substitute_teacher_id") REFERENCES "teacher_profiles"("user_id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scores" ADD CONSTRAINT "scores_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scores" ADD CONSTRAINT "scores_assessment_id_class_id_fkey" FOREIGN KEY ("assessment_id", "class_id") REFERENCES "assessment_classes"("assessment_id", "class_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_history" ADD CONSTRAINT "score_history_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "score_adjustments" ADD CONSTRAINT "score_adjustments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_ratings" ADD CONSTRAINT "conduct_ratings_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conduct_history" ADD CONSTRAINT "conduct_history_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_attempts" ADD CONSTRAINT "quiz_attempts_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_cards" ADD CONSTRAINT "report_cards_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "student_profiles"("user_id") ON DELETE RESTRICT ON UPDATE CASCADE;

