// Bước 30 – dựng HTML hiển thị từ nội dung đã lọc ở server (hoặc HTML của trình soạn khi xem trước):
// - khối YouTube chỉ có id (11 ký tự, đã kiểm ở server) → iframe youtube-nocookie (sandbox, allow tối thiểu, tải lười);
//   người dùng không bao giờ lưu được iframe;
// - bảng được bọc khung cuộn ngang (điện thoại), focus được bằng bàn phím.
const YOUTUBE = /<div class="embed-youtube" data-youtube-id="([A-Za-z0-9_-]{11})"><\/div>/g;

export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

export function renderRichHtml(html: string): string {
  return html
    .replace(
      YOUTUBE,
      (_, id: string) =>
        `<div class="embed-youtube"><iframe src="${YOUTUBE_EMBED_ORIGIN}/embed/${id}" title="Video YouTube" loading="lazy" ` +
        `sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" ` +
        `allow="encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`,
    )
    .replace(/<table\b[^>]*>/g, '<div class="table-scroll" role="region" aria-label="Bảng" tabindex="0"><table>')
    .replace(/<\/table>/g, "</table></div>");
}
