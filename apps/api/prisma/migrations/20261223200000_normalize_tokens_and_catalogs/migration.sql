-- Chuẩn hoá nhóm tài khoản và học vụ (phần 1):
--   refresh_tokens + activation_codes + email_tokens  → user_tokens(purpose)
--   conduct_reopens + adjustment_reopens              → edit_reopens(kind)
--   admission_stats (nhóm lặp benchmark_nv1/2/3)      → admission_quotas + admission_benchmarks
--   rooms.kind, subjects.room_kind (chuỗi tự do)      → room_kinds
--   classes.subject_combo (chuỗi tự do)               → subject_combinations
--   semesters.name (suy ra từ number)                 → bỏ
-- Dữ liệu đang có được chép sang bảng mới trước khi xoá bảng cũ.

-- ───────── 1. Token ─────────
CREATE TYPE "token_purpose" AS ENUM ('REFRESH', 'ACTIVATION', 'EMAIL_VERIFY', 'PASSWORD_RESET');

CREATE TABLE "user_tokens" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "purpose" "token_purpose" NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "address_hash" CHAR(64),
    "user_agent" VARCHAR(255),
    "ip" INET,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "revoked_at" TIMESTAMPTZ,
    "created_by" BIGINT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "user_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "user_tokens_expiry_check" CHECK ("expires_at" > "created_at"),
    CONSTRAINT "user_tokens_address_check" CHECK ("address_hash" IS NULL OR "purpose" = 'EMAIL_VERIFY')
);

-- Dòng có hạn không sau lúc tạo thì đã hết hiệu lực từ đầu: không chép.
INSERT INTO "user_tokens" ("user_id", "purpose", "token_hash", "user_agent", "ip", "expires_at", "revoked_at", "created_at")
SELECT "user_id", 'REFRESH', "token_hash", "user_agent", "ip", "expires_at", "revoked_at", "created_at"
FROM "refresh_tokens" WHERE "expires_at" > "created_at" ORDER BY "id";

INSERT INTO "user_tokens" ("user_id", "purpose", "token_hash", "expires_at", "used_at", "revoked_at", "created_by", "created_at")
SELECT a."user_id", 'ACTIVATION', a."code_hash", a."expires_at", a."used_at", a."revoked_at", u."id", a."created_at"
FROM "activation_codes" a LEFT JOIN "users" u ON u."id" = a."created_by"
WHERE a."expires_at" > a."created_at" ORDER BY a."id";

INSERT INTO "user_tokens" ("user_id", "purpose", "token_hash", "address_hash", "expires_at", "used_at", "created_at")
SELECT "user_id", 'EMAIL_VERIFY', "token_hash", "address_hash", "expires_at", "used_at", "created_at"
FROM "email_tokens" WHERE "expires_at" > "created_at" ORDER BY "id";

CREATE UNIQUE INDEX "user_tokens_token_hash_key" ON "user_tokens"("token_hash");
CREATE INDEX "user_tokens_user_id_purpose_idx" ON "user_tokens"("user_id", "purpose");
CREATE INDEX "user_tokens_created_by_idx" ON "user_tokens"("created_by");
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_tokens" ADD CONSTRAINT "user_tokens_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DROP TABLE "refresh_tokens";
DROP TABLE "activation_codes";
DROP TABLE "email_tokens";

-- ───────── 2. Lần mở lại (rèn luyện, điều chỉnh điểm) ─────────
CREATE TYPE "reopen_kind" AS ENUM ('CONDUCT', 'ADJUSTMENT');

CREATE TABLE "edit_reopens" (
    "id" BIGSERIAL NOT NULL,
    "kind" "reopen_kind" NOT NULL,
    "class_id" BIGINT NOT NULL,
    "semester_id" BIGINT,
    "reason" VARCHAR(300) NOT NULL,
    "until_at" TIMESTAMPTZ NOT NULL,
    "opened_by" BIGINT NOT NULL,
    "opened_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "edit_reopens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "edit_reopens_scope_check" CHECK (("kind" = 'CONDUCT') = ("semester_id" IS NOT NULL)),
    CONSTRAINT "edit_reopens_until_check" CHECK ("until_at" > "opened_at")
);

INSERT INTO "edit_reopens" ("kind", "class_id", "semester_id", "reason", "until_at", "opened_by", "opened_at")
SELECT 'CONDUCT', "class_id", "semester_id", "reason", "until", "opened_by", "opened_at" FROM "conduct_reopens" ORDER BY "id";
INSERT INTO "edit_reopens" ("kind", "class_id", "reason", "until_at", "opened_by", "opened_at")
SELECT 'ADJUSTMENT', "class_id", "reason", "until", "opened_by", "opened_at" FROM "adjustment_reopens" ORDER BY "id";

CREATE INDEX "edit_reopens_class_id_idx" ON "edit_reopens"("class_id");
CREATE INDEX "edit_reopens_semester_id_idx" ON "edit_reopens"("semester_id");
CREATE INDEX "edit_reopens_opened_by_idx" ON "edit_reopens"("opened_by");
ALTER TABLE "edit_reopens" ADD CONSTRAINT "edit_reopens_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "edit_reopens" ADD CONSTRAINT "edit_reopens_semester_id_fkey" FOREIGN KEY ("semester_id") REFERENCES "semesters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "edit_reopens" ADD CONSTRAINT "edit_reopens_opened_by_fkey" FOREIGN KEY ("opened_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

DROP TABLE "conduct_reopens";
DROP TABLE "adjustment_reopens";

-- ───────── 3. Tuyển sinh ─────────
CREATE TABLE "admission_quotas" (
    "school_year_id" BIGINT NOT NULL,
    "quota" INTEGER NOT NULL,
    "note" TEXT,
    CONSTRAINT "admission_quotas_pkey" PRIMARY KEY ("school_year_id"),
    CONSTRAINT "admission_quotas_quota_check" CHECK ("quota" > 0)
);
CREATE TABLE "admission_benchmarks" (
    "school_year_id" BIGINT NOT NULL,
    "wish_no" SMALLINT NOT NULL,
    "benchmark" DECIMAL(4,2) NOT NULL,
    CONSTRAINT "admission_benchmarks_pkey" PRIMARY KEY ("school_year_id", "wish_no"),
    CONSTRAINT "admission_benchmarks_wish_check" CHECK ("wish_no" BETWEEN 1 AND 3),
    CONSTRAINT "admission_benchmarks_value_check" CHECK ("benchmark" BETWEEN 0 AND 50)
);

-- Số liệu tuyển sinh giờ gắn với năm học có thật. Năm chưa khai báo thì dừng lại để quản trị thêm năm học, không âm thầm bỏ dữ liệu.
DO $$
DECLARE missing text;
BEGIN
  SELECT string_agg(a."school_year", ', ') INTO missing
  FROM "admission_stats" a WHERE NOT EXISTS (SELECT 1 FROM "school_years" y WHERE y."name" = a."school_year");
  IF missing IS NOT NULL THEN
    RAISE EXCEPTION 'Số liệu tuyển sinh của năm % chưa có năm học tương ứng; hãy thêm năm học trước khi chạy migration', missing;
  END IF;
END $$;

INSERT INTO "admission_quotas" ("school_year_id", "quota", "note")
SELECT y."id", a."quota", a."note" FROM "admission_stats" a JOIN "school_years" y ON y."name" = a."school_year";
INSERT INTO "admission_benchmarks" ("school_year_id", "wish_no", "benchmark")
SELECT y."id", v."wish_no", v."benchmark"
FROM "admission_stats" a
JOIN "school_years" y ON y."name" = a."school_year"
CROSS JOIN LATERAL (VALUES (1, a."benchmark_nv1"), (2, a."benchmark_nv2"), (3, a."benchmark_nv3")) AS v("wish_no", "benchmark")
WHERE v."benchmark" IS NOT NULL;

ALTER TABLE "admission_quotas" ADD CONSTRAINT "admission_quotas_school_year_id_fkey" FOREIGN KEY ("school_year_id") REFERENCES "school_years"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "admission_benchmarks" ADD CONSTRAINT "admission_benchmarks_school_year_id_fkey" FOREIGN KEY ("school_year_id") REFERENCES "admission_quotas"("school_year_id") ON DELETE CASCADE ON UPDATE CASCADE;
DROP TABLE "admission_stats";

-- ───────── 4. Loại phòng ─────────
-- Mã sinh từ tên (giống catalogCode() trong mã nguồn) nên cùng một tên luôn về đúng một dòng.
CREATE TABLE "room_kinds" (
    "id" BIGSERIAL NOT NULL,
    "code" VARCHAR(30) NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    CONSTRAINT "room_kinds_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "room_kinds_code_key" ON "room_kinds"("code");

INSERT INTO "room_kinds" ("code", "name") VALUES ('STANDARD', 'Phòng học thường');
INSERT INTO "room_kinds" ("code", "name")
SELECT 'RK-' || left(md5(k."name"), 12), k."name"
FROM (SELECT "kind" AS "name" FROM "rooms" WHERE "kind" IS NOT NULL
      UNION SELECT "room_kind" FROM "subjects" WHERE "room_kind" IS NOT NULL) k ORDER BY k."name";

ALTER TABLE "rooms" ADD COLUMN "room_kind_id" BIGINT;
UPDATE "rooms" r SET "room_kind_id" = k."id" FROM "room_kinds" k
WHERE k."code" = coalesce('RK-' || left(md5(r."kind"), 12), 'STANDARD');
ALTER TABLE "rooms" ALTER COLUMN "room_kind_id" SET NOT NULL;
ALTER TABLE "rooms" DROP COLUMN "kind";

ALTER TABLE "subjects" ADD COLUMN "room_kind_id" BIGINT;
UPDATE "subjects" s SET "room_kind_id" = k."id" FROM "room_kinds" k WHERE k."code" = 'RK-' || left(md5(s."room_kind"), 12);
ALTER TABLE "subjects" DROP COLUMN "room_kind";

CREATE INDEX "rooms_room_kind_id_idx" ON "rooms"("room_kind_id");
CREATE INDEX "subjects_room_kind_id_idx" ON "subjects"("room_kind_id");
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_room_kind_id_fkey" FOREIGN KEY ("room_kind_id") REFERENCES "room_kinds"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "subjects" ADD CONSTRAINT "subjects_room_kind_id_fkey" FOREIGN KEY ("room_kind_id") REFERENCES "room_kinds"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ───────── 5. Tổ hợp môn ─────────
CREATE TABLE "subject_combinations" (
    "id" BIGSERIAL NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "name" VARCHAR(150) NOT NULL,
    CONSTRAINT "subject_combinations_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "subject_combinations_code_key" ON "subject_combinations"("code");
CREATE TABLE "combination_subjects" (
    "combination_id" BIGINT NOT NULL,
    "subject_id" BIGINT NOT NULL,
    CONSTRAINT "combination_subjects_pkey" PRIMARY KEY ("combination_id", "subject_id")
);
CREATE INDEX "combination_subjects_subject_id_idx" ON "combination_subjects"("subject_id");
ALTER TABLE "combination_subjects" ADD CONSTRAINT "combination_subjects_combination_id_fkey" FOREIGN KEY ("combination_id") REFERENCES "subject_combinations"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "combination_subjects" ADD CONSTRAINT "combination_subjects_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

INSERT INTO "subject_combinations" ("code", "name")
SELECT DISTINCT 'TH-' || left(md5(btrim("subject_combo")), 12), btrim("subject_combo")
FROM "classes" WHERE btrim("subject_combo") <> '';
ALTER TABLE "classes" ADD COLUMN "combination_id" BIGINT;
UPDATE "classes" c SET "combination_id" = s."id" FROM "subject_combinations" s WHERE s."code" = 'TH-' || left(md5(btrim(c."subject_combo")), 12);
ALTER TABLE "classes" DROP COLUMN "subject_combo";
CREATE INDEX "classes_combination_id_idx" ON "classes"("combination_id");
ALTER TABLE "classes" ADD CONSTRAINT "classes_combination_id_fkey" FOREIGN KEY ("combination_id") REFERENCES "subject_combinations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- ───────── 6. Học kỳ ─────────
ALTER TABLE "semesters" DROP COLUMN "name";
ALTER TABLE "semesters" ALTER COLUMN "number" SET DATA TYPE SMALLINT;
