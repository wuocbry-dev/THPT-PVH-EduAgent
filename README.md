# Website Trường THPT Phan Văn Hớn tích hợp trợ lý AI

Hệ thống gồm trang thông tin công khai của trường và sáu cổng làm việc cho quản trị viên, ban giám hiệu, biên tập viên, thủ thư, giáo viên và học sinh. Trợ lý AI hỗ trợ công việc hằng ngày trên web và Telegram, luôn làm theo đúng quyền của người ra lệnh.

Đồ án chuyên ngành, lớp 23DTHB7. Sinh viên thực hiện: Nguyễn Văn Quốc, Đỗ Duy Long. Giảng viên hướng dẫn: ThS. Nguyễn Hữu Trung.

## Chức năng chính

| Nhóm | Nội dung |
|---|---|
| Trang công khai | Giới thiệu, khối lớp, tuyển sinh, tin tức, lịch sự kiện, thư viện, liên hệ |
| Học vụ | Năm học, lớp, môn, hồ sơ giáo viên và học sinh, nhập danh sách từ Excel, chuyển năm học |
| Giảng dạy | Phân công, thời khoá biểu (chặn trùng tiết, gợi ý xếp lịch), dạy thay |
| Điểm | Đợt thi, nhập điểm có hạn, khoá sổ, đề nghị điều chỉnh, tổng kết theo Thông tư 22, phiếu liên lạc |
| Nội dung | Soạn và duyệt bài, thông báo theo đối tượng, đăng Facebook, lịch nội dung |
| Học liệu | Thư viện số, trắc nghiệm ôn tập |
| Vận hành | Phân quyền, nhật ký hoạt động, giám sát, sao lưu, email |

### Trợ lý AI

- **Nhân sự:** tra cứu, soạn bài, tạo sự kiện, giao việc, gửi thông báo trên web hoặc Telegram.
- **Học sinh:** hỏi bài dựa trên tài liệu trong thư viện số, câu trả lời có ghi nguồn.
- **Khách:** hỏi thông tin công khai của trường.

Thao tác ảnh hưởng tới người khác, như đăng bài hay gửi thông báo, chỉ chạy sau khi người ra lệnh bấm xác nhận. Trợ lý không đọc được điểm, rèn luyện hay kết quả tổng kết.

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Web | Next.js 16, React 19, Tailwind CSS 4, Tiptap |
| API | NestJS 12, Prisma 7, zod |
| Dữ liệu | PostgreSQL 17 (129 bảng, 16 view), Redis và BullMQ |
| AI và Telegram | Claude Agent SDK, grammY |
| Lưu trữ tệp | Thư mục trên máy hoặc Cloudflare R2 |

## Chạy bằng Docker

Chỉ cần cài [Docker Desktop](https://www.docker.com/products/docker-desktop/). Tại thư mục gốc:

```bash
docker compose up -d --build
```

Lần đầu mất khoảng 5 đến 15 phút, hệ thống tự tạo cơ sở dữ liệu và nạp dữ liệu mẫu. Xong thì mở http://localhost:3000.

| Việc | Lệnh |
|---|---|
| Dừng, giữ dữ liệu | `docker compose down` |
| Chạy lại | `docker compose up -d` |
| Xoá hết dữ liệu để làm lại từ đầu | `docker compose down -v` |
| Xem log | `docker compose logs -f api` |

Nếu máy đã dùng cổng 3000, 5432 hoặc 6379, tạo tệp `.env` cạnh `docker-compose.yml` rồi chạy lại lệnh đầu tiên và mở http://localhost:3100:

```env
WEB_PORT=3100
DB_PORT=55432
REDIS_PORT=56379
```

Cấu hình Docker này dành cho máy cá nhân, không dùng để đưa lên máy chủ thật.

## Tài khoản mẫu

Mật khẩu chung: `Pvh@2026`. Toàn bộ là dữ liệu giả để thử nghiệm.

| Vai trò | Đăng nhập |
|---|---|
| Quản trị viên | `admin@pvh.edu.vn` |
| Ban giám hiệu | `bgh@pvh.edu.vn` |
| Biên tập viên | `bientap@pvh.edu.vn` |
| Thủ thư | `thuthu@pvh.edu.vn` |
| Giáo viên | `gv.toan2@pvh.edu.vn` |
| Học sinh | `HS260007` |

## Chạy để phát triển

Cần Node.js 24, pnpm 12.14 và Docker (cho PostgreSQL và Redis).

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local
```

Mở `apps/api/.env`, điền `JWT_ACCESS_SECRET` bằng một chuỗi ngẫu nhiên từ 32 ký tự. Sau đó tạo cơ sở dữ liệu và chạy:

```bash
pnpm db:up
pnpm --filter api db:deploy
pnpm db:seed
pnpm --filter api db:seed-demo
pnpm dev
```

Web chạy ở http://localhost:3000, API ở http://localhost:4000/api. Lần sau chỉ cần `pnpm db:up` và `pnpm dev`.

| Lệnh | Việc |
|---|---|
| `pnpm build` | Build toàn bộ dự án |
| `pnpm lint` | Kiểm tra mã nguồn |
| `pnpm test` | Chạy unit test và e2e trên cơ sở dữ liệu riêng (`DATABASE_URL_TEST`) |
| `pnpm db:studio` | Xem dữ liệu bằng Prisma Studio |

## Dịch vụ ngoài

Các dịch vụ dưới đây không bắt buộc; thiếu khoá thì chỉ chức năng tương ứng không hoạt động. Khoá đặt trong `apps/api/.env`, tệp này không đưa lên git. Giải thích từng biến có trong [`apps/api/.env.example`](apps/api/.env.example).

| Dịch vụ | Biến cần đặt |
|---|---|
| Trợ lý AI | `ANTHROPIC_API_KEY` |
| Bot Telegram | `TELEGRAM_BOT_TOKEN` (tạo bot bằng [@BotFather](https://t.me/BotFather)) |
| Gửi email thật | `MAIL_DRIVER=smtp` và các biến `MAIL_*` |
| Cloudflare R2 | `STORAGE_DRIVER=r2` và các biến `R2_*` |
| Đăng Facebook | `SOCIAL_TOKEN_KEY`, rồi kết nối Fanpage trong cổng quản trị |

Để dùng bot, mở trang **Tài khoản** trên web, bấm **Liên kết Telegram** rồi gửi mã nhận được cho bot. Mỗi bot chỉ chạy trên một máy tại một thời điểm.

## Cấu trúc mã nguồn

```text
apps/
  api/            REST API, trợ lý AI, bot Telegram, tác vụ nền
    prisma/       Lược đồ, migration, dữ liệu mẫu
    src/features/ Mỗi chức năng một thư mục
    test/         Test e2e
  web/            Trang công khai và sáu cổng theo vai trò
    src/app/      Định tuyến
    src/features/ Giao diện theo từng chức năng
packages/
  shared/         Kiểu dữ liệu, vai trò, quyền và quy tắc dùng chung
docker/           Script khởi động và nạp dữ liệu có sẵn
```

## Bảo mật

- API kiểm tra quyền ở mọi thao tác; test gọi từng endpoint bằng từng vai trò để đối chiếu.
- Quản trị viên không xem được điểm. Giáo viên chỉ nhập điểm của lớp, môn được phân công; giáo viên chủ nhiệm xem thêm điểm đã công bố của lớp mình.
- Mọi lần sửa điểm đều được lưu lịch sử và không xoá được từ ứng dụng.
- Phiên đăng nhập dùng cookie `HttpOnly`; giới hạn số lần đăng nhập sai và số yêu cầu.
- Tài liệu nội bộ nằm ở kho riêng tư, chỉ mở bằng liên kết hết hạn sau 5 phút.
