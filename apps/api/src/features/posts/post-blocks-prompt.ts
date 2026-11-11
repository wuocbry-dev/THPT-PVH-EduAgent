import { POST_BLOCKS, POST_ATTACHMENTS_MAX } from '@pvh/shared';

// Bước 30 – hướng dẫn cú pháp khối nội dung cho AI Agent, sinh từ POST_BLOCKS (@pvh/shared), cùng nguồn với bộ lọc
// server và trình soạn web. Thêm khối mới ở POST_BLOCKS là tự có trong prompt và mô tả tool (unit test kiểm tra).

// Danh sách tên khối, ghép vào mô tả tool tạo/sửa bài.
export const POST_BLOCK_NAMES = POST_BLOCKS.map((b) => b.label).join(', ');

// Từng khối: tên, cách dùng, HTML mẫu.
export function postBlocksGuide(): string {
  return POST_BLOCKS.map((b) => `• ${b.label}: ${b.hint}\n  Mẫu: ${b.example}`).join('\n');
}

// Mẫu bố cục tin sự kiện của trường (tham khảo các trang tin trường học): sapo, thông tin chính, mục đánh số, bảng nếu có
// số liệu, ảnh xen giữa có chú thích, lời kêu gọi cuối bài.
export const NEWS_LAYOUT = `Bố cục gợi ý cho tin sự kiện của trường (chỉ dùng phần có thông tin thật):
1. summary (sapo): 1–3 câu nêu sự kiện chính, hiện in đậm dưới tiêu đề.
2. Hộp nổi bật thông tin chính: các dòng <strong>Thời gian:</strong>, <strong>Địa điểm:</strong>, <strong>Đối tượng:</strong>, <strong>Hình thức tổ chức:</strong>.
3. Các mục đánh số bằng <h2> ("1. Mục đích", "2. Nội dung", "3. Giải thưởng"…), mục con <h3>, danh sách <ul>/<ol>.
4. Bảng (thead + tbody) khi có số liệu: thang điểm, lịch thi, cơ cấu giải… Chỉ dùng số liệu người dùng cung cấp.
5. Ảnh có chú thích đặt xen giữa các mục, đúng chỗ liên quan; nhiều ảnh cùng chủ đề dùng album.
6. <hr> trước phần kết; lời kêu gọi cuối bài căn giữa, in đậm nghiêng.
7. Tệp người dùng gửi (PDF, Word, Excel, PowerPoint): đưa vào attachments (tối đa ${POST_ATTACHMENTS_MAX} tệp), không chèn vào nội dung. Tài liệu nội bộ không đính vào tin tức (nhắc người dùng dùng Thư viện số).`;
