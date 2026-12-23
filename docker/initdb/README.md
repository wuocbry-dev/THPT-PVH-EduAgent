# Dữ liệu ban đầu của CSDL trong Docker

Để trống thư mục này: lần chạy đầu, hệ thống tự tạo CSDL và nạp dữ liệu mẫu.

Muốn mang dữ liệu từ máy khác sang: chép **một** tệp sao lưu (`.sql` hoặc `.sql.gz`) vào đây **trước lần chạy đầu tiên**.
PostgreSQL chỉ đọc thư mục này khi CSDL còn trống; muốn nạp lại thì chạy `docker compose down -v` (xoá dữ liệu trong Docker).

Tạo tệp sao lưu ở máy cũ:

```bash
pg_dump --no-owner --no-privileges --format=plain -Z gzip -h localhost -U pvh -d <tên CSDL> -f pvh.sql.gz
```

Tệp sao lưu chứa dữ liệu cá nhân và điểm nên không được đưa lên git (đã chặn trong `.gitignore`).
