-- Tệp âm thanh của Thư viện số (thêm giá trị enum phải nằm ở migration riêng trước khi dùng).
ALTER TYPE "media_kind" ADD VALUE IF NOT EXISTS 'AUDIO';
