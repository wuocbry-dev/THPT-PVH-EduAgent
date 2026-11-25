-- AlterTable
ALTER TABLE "media" ADD COLUMN     "height" INTEGER,
ADD COLUMN     "width" INTEGER;

-- Bước 50: kích thước ảnh luôn dương khi có (đọc từ tệp lúc tải lên; video/tệp để trống).
ALTER TABLE "media" ADD CONSTRAINT "media_width_positive" CHECK ("width" IS NULL OR "width" > 0);
ALTER TABLE "media" ADD CONSTRAINT "media_height_positive" CHECK ("height" IS NULL OR "height" > 0);
