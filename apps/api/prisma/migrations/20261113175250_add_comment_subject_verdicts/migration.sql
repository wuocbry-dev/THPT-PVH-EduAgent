-- CreateEnum
CREATE TYPE "ScoreVerdict" AS ENUM ('PASS', 'FAIL');

-- AlterTable
ALTER TABLE "score_adjustments" ADD COLUMN     "new_verdict" "ScoreVerdict",
ADD COLUMN     "old_verdict" "ScoreVerdict";

-- AlterTable
ALTER TABLE "score_history" ADD COLUMN     "new_verdict" "ScoreVerdict",
ADD COLUMN     "old_verdict" "ScoreVerdict";

-- AlterTable
ALTER TABLE "scores" ADD COLUMN     "verdict" "ScoreVerdict";

-- Môn đánh giá bằng nhận xét (bước 34): GRADED ⇔ có đúng một trong hai giá trị (điểm số hoặc Đạt/Chưa đạt);
-- vắng/miễn thì không có giá trị nào.
ALTER TABLE "scores" DROP CONSTRAINT "scores_value_status";
ALTER TABLE "scores" ADD CONSTRAINT "scores_value_status" CHECK (
  CASE WHEN "status" = 'GRADED' THEN ("value" IS NULL) <> ("verdict" IS NULL)
       ELSE "value" IS NULL AND "verdict" IS NULL END
);

-- Môn tính điểm phải có điểm số, môn nhận xét phải có Đạt/Chưa đạt (CHECK không xem được bảng subjects).
CREATE FUNCTION scores_match_grading_type() RETURNS trigger AS $$
DECLARE
  kind "GradingType";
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

CREATE TRIGGER scores_grading_type BEFORE INSERT OR UPDATE ON "scores"
  FOR EACH ROW EXECUTE FUNCTION scores_match_grading_type();

-- Đã có đợt thi thì không đổi cách đánh giá của môn (điểm cũ sẽ không còn khớp).
CREATE FUNCTION subjects_grading_type_locked() RETURNS trigger AS $$
BEGIN
  IF NEW."grading_type" <> OLD."grading_type" AND EXISTS (SELECT 1 FROM "assessments" WHERE "subject_id" = OLD."id") THEN
    RAISE EXCEPTION 'Môn đã có đợt kiểm tra, không đổi được cách đánh giá' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER subjects_grading_type_locked BEFORE UPDATE OF "grading_type" ON "subjects"
  FOR EACH ROW EXECUTE FUNCTION subjects_grading_type_locked();
