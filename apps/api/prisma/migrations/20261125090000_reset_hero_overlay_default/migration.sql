-- Mặc định của lớp phủ banner đổi từ 'medium' sang 'none'. Form Cấu hình cũ tự lưu cứng giá trị mặc định khi quản trị sửa ô khác,
-- nên xoá giá trị mặc định cũ để dùng mặc định mới (mức quản trị tự chọn khác thì giữ nguyên).
DELETE FROM "system_settings" WHERE "key" = 'site.hero_overlay' AND "value" = 'medium';
