-- Bước 43 (1/2): địa chỉ nhận thông báo và xác minh email. Email đăng nhập giữ nguyên vai trò (đăng nhập, quên mật khẩu);
-- notify_email chỉ để nhận thông báo, không UNIQUE (anh chị em có thể dùng chung email gia đình). Chưa xác minh → không gửi.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "email_fail_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "email_paused_at" TIMESTAMPTZ,
ADD COLUMN     "email_verified_at" TIMESTAMPTZ,
ADD COLUMN     "notify_also_regular" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "notify_email" VARCHAR(150),
ADD COLUMN     "notify_email_verified_at" TIMESTAMPTZ,
ADD COLUMN     "notify_quiet_end" VARCHAR(5),
ADD COLUMN     "notify_quiet_start" VARCHAR(5);

ALTER TABLE "users" ADD CONSTRAINT "users_email_fail_count_check" CHECK ("email_fail_count" >= 0);
ALTER TABLE "users" ADD CONSTRAINT "users_notify_email_verified_check" CHECK ("notify_email" IS NOT NULL OR "notify_email_verified_at" IS NULL);
ALTER TABLE "users" ADD CONSTRAINT "users_notify_quiet_check" CHECK (
  ("notify_quiet_start" IS NULL) = ("notify_quiet_end" IS NULL)
  AND ("notify_quiet_start" IS NULL OR "notify_quiet_start" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  AND ("notify_quiet_end" IS NULL OR "notify_quiet_end" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
);

-- CreateTable (chỉ lưu hash của token ngẫu nhiên và hash địa chỉ lúc gửi link)
CREATE TABLE "email_tokens" (
    "id" BIGSERIAL NOT NULL,
    "user_id" BIGINT NOT NULL,
    "purpose" VARCHAR(20) NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "address_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ NOT NULL,
    "used_at" TIMESTAMPTZ,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_tokens_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "email_tokens_purpose_check" CHECK ("purpose" IN ('VERIFY_LOGIN', 'VERIFY_NOTIFY'))
);

-- CreateIndex
CREATE UNIQUE INDEX "email_tokens_token_hash_key" ON "email_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "email_tokens_user_id_created_at_idx" ON "email_tokens"("user_id", "created_at");

-- AddForeignKey
ALTER TABLE "email_tokens" ADD CONSTRAINT "email_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
