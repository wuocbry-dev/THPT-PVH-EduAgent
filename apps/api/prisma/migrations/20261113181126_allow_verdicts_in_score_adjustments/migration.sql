-- Đề nghị điều chỉnh cho môn đánh giá bằng nhận xét (bước 34): GRADED ⇔ có đúng một trong hai giá trị (điểm số hoặc
-- Đạt/Chưa đạt); xoá ô (new_status rỗng) hoặc vắng thì không có giá trị nào. Cùng quy tắc với scores_value_status.
ALTER TABLE "score_adjustments" DROP CONSTRAINT "score_adjustments_new_value_status";
ALTER TABLE "score_adjustments" ADD CONSTRAINT "score_adjustments_new_value_status" CHECK (
  CASE WHEN "new_status" = 'GRADED' THEN ("new_value" IS NULL) <> ("new_verdict" IS NULL)
       ELSE "new_value" IS NULL AND "new_verdict" IS NULL END
);
