-- Chuyển năm học theo dạng chuẩn 3: ba cột JSON của year_rollovers (created, skips, summary) thành hai bảng con rollover_items và
-- rollover_skips; bỏ to_year_name (đọc từ school_years). Số lượng đếm từ rollover_items.

CREATE TABLE "rollover_items" (
  "rollover_id" BIGINT NOT NULL,
  "item_type" VARCHAR(30) NOT NULL,
  "item_id" BIGINT NOT NULL,
  CONSTRAINT "rollover_items_pkey" PRIMARY KEY ("rollover_id", "item_type", "item_id")
);
CREATE TABLE "rollover_skips" (
  "rollover_id" BIGINT NOT NULL,
  "check_key" VARCHAR(40) NOT NULL,
  "affected_count" INTEGER NOT NULL,
  "reason" VARCHAR(300) NOT NULL,
  CONSTRAINT "rollover_skips_pkey" PRIMARY KEY ("rollover_id", "check_key"),
  CONSTRAINT "rollover_skips_check_1" CHECK ("affected_count" >= 0)
);
ALTER TABLE "rollover_items" ADD CONSTRAINT "rollover_items_rollover_id_fkey" FOREIGN KEY ("rollover_id") REFERENCES "year_rollovers"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "rollover_skips" ADD CONSTRAINT "rollover_skips_rollover_id_fkey" FOREIGN KEY ("rollover_id") REFERENCES "year_rollovers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Lần chuyển cũ: chuyển các mã đã ghi. Xếp lớp năm mới chia lên lớp/ở lại theo khối (lần đã hoàn tác không còn lớp để so: tính là lên lớp).
-- Mã băm nội dung không dựng lại được nên lần chuyển cũ không hoàn tác được nữa (vốn chỉ trong 24 giờ).
INSERT INTO "rollover_items" ("rollover_id", "item_type", "item_id")
SELECT r."id", 'CLASS', (x ->> 'id')::bigint FROM "year_rollovers" r, jsonb_array_elements(coalesce(r."created" -> 'classes', '[]')) x
UNION SELECT r."id", 'ASSIGNMENT', (x ->> 'id')::bigint FROM "year_rollovers" r, jsonb_array_elements(coalesce(r."created" -> 'assignments', '[]')) x
UNION SELECT r."id", 'GRADUATED', (x ->> 'enrollmentId')::bigint FROM "year_rollovers" r, jsonb_array_elements(coalesce(r."created" -> 'graduated', '[]')) x
UNION SELECT r."id", 'PENDING', x::bigint FROM "year_rollovers" r, jsonb_array_elements_text(coalesce(r."created" -> 'pendingStudentIds', '[]')) x
UNION SELECT r."id", 'LOCKED_' || (x ->> 'previous'), (x ->> 'id')::bigint FROM "year_rollovers" r, jsonb_array_elements(coalesce(r."created" -> 'lockedUsers', '[]')) x
UNION SELECT r."id", CASE WHEN ng."level" <= og."level" THEN 'REPEATED' ELSE 'PROMOTED' END, x::bigint
  FROM "year_rollovers" r CROSS JOIN LATERAL jsonb_array_elements_text(coalesce(r."created" -> 'enrollmentIds', '[]')) x
  LEFT JOIN "class_enrollments" ne ON ne."id" = x::bigint LEFT JOIN "classes" nc ON nc."id" = ne."class_id" LEFT JOIN "grades" ng ON ng."id" = nc."grade_id"
  LEFT JOIN LATERAL (SELECT g."level" FROM "class_enrollments" e JOIN "classes" c ON c."id" = e."class_id" JOIN "grades" g ON g."id" = c."grade_id"
                     WHERE e."student_id" = ne."student_id" AND c."school_year_id" = r."from_year_id" LIMIT 1) og ON true;
INSERT INTO "rollover_skips" ("rollover_id", "check_key", "affected_count", "reason")
SELECT DISTINCT ON (r."id", s ->> 'key') r."id", s ->> 'key', coalesce((s ->> 'count')::int, 0), left(coalesce(s ->> 'reason', ''), 300)
FROM "year_rollovers" r, jsonb_array_elements(CASE jsonb_typeof(r."skips") WHEN 'array' THEN r."skips" ELSE '[]' END) s;

UPDATE "year_rollovers" SET "undone_by" = NULL WHERE "undone_by" IS NOT NULL AND NOT EXISTS (SELECT 1 FROM "users" u WHERE u."id" = "undone_by");
ALTER TABLE "year_rollovers" DROP COLUMN "to_year_name", DROP COLUMN "skips", DROP COLUMN "summary", DROP COLUMN "created",
  ADD CONSTRAINT "year_rollovers_check_1" CHECK ("from_year_id" <> "to_year_id"),
  ADD CONSTRAINT "year_rollovers_check_2" CHECK ("undone_at" IS NULL OR "undone_at" >= "performed_at"),
  ADD CONSTRAINT "year_rollovers_undone_by_fkey" FOREIGN KEY ("undone_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "year_rollovers_to_year_id_idx" ON "year_rollovers"("to_year_id");
CREATE INDEX "year_rollovers_performed_by_idx" ON "year_rollovers"("performed_by");
CREATE INDEX "year_rollovers_undone_by_idx" ON "year_rollovers"("undone_by");
