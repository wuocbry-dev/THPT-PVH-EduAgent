-- Bổ sung bước 43: nhân sự chọn dùng email nhận thông báo đã xác minh làm email đăng nhập (song song với tài khoản cấp sẵn).
-- Chỉ bật được khi địa chỉ đã xác minh; đổi/xoá địa chỉ thì phải tắt trước (ứng dụng tự tắt). Không hai tài khoản cùng bật
-- một địa chỉ (index duy nhất một phần); trùng với email đăng nhập của tài khoản khác do ứng dụng chặn.

-- AlterTable
ALTER TABLE "users" ADD COLUMN "notify_login" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "users" ADD CONSTRAINT "users_notify_login_check" CHECK (NOT "notify_login" OR ("notify_email" IS NOT NULL AND "notify_email_verified_at" IS NOT NULL));

-- CreateIndex
CREATE UNIQUE INDEX "users_notify_login_email_key" ON "users"("notify_email") WHERE "notify_login";
