import { imageShape, isUprightShape, type ImageShape } from "@pvh/shared";

// Bước 30 – dựng HTML hiển thị từ nội dung đã lọc ở server (hoặc HTML của trình soạn khi xem trước):
// - khối YouTube chỉ có id (11 ký tự, đã kiểm ở server) → iframe youtube-nocookie (sandbox, allow tối thiểu, tải lười);
//   người dùng không bao giờ lưu được iframe;
// - bảng được bọc khung cuộn ngang (điện thoại), focus được bằng bàn phím.
// Bước 50 – ảnh theo kích thước thật (`width`/`height` do API chèn lúc đọc, không lưu trong bài): lớp hiển thị `show-*`
// chỉ có ở HTML đầu ra; album thành hàng đều (`.photo-rows`, tỉ lệ thật qua `--ar`); ảnh bấm được để xem lớn.
const YOUTUBE = /<div class="embed-youtube" data-youtube-id="([A-Za-z0-9_-]{11})"><\/div>/g;
const FIGURE_IMAGE = /<figure class="img ([a-z-]+)">(\s*)<img\b([^>]*)>/g;
const GALLERY = /<figure class="gallery"([^>]*)>([\s\S]*?)<\/figure>/g;
const IMG = /<img\b[^>]*>/g;
const CAPTION = /<figcaption>[\s\S]*?<\/figcaption>/;

export const YOUTUBE_EMBED_ORIGIN = "https://www.youtube-nocookie.com";

// Thiếu kích thước thì album dùng tỉ lệ 4:3.
const FALLBACK_RATIO = 4 / 3;

export type ImageView = "full" | "center" | "small" | "side";

// Bố cục hiển thị của một ảnh: `img-auto` chọn theo hình dạng (ngang/không rõ → rộng hết khung, vuông → giữa,
// dọc → bên cạnh chữ); kiểu đã chọn tay giữ nguyên. `upright`: ảnh dọc ở kiểu cũ thì giới hạn chiều cao, đặt giữa.
export function imageView(layout: string, shape: ImageShape): { view: ImageView; upright: boolean } {
  const upright = isUprightShape(shape);
  switch (layout) {
    case "img-auto":
      return { view: upright ? "side" : shape === "square" ? "center" : "full", upright };
    case "img-side":
      return { view: "side", upright };
    case "img-center":
      return { view: "center", upright };
    case "img-small":
      return { view: "small", upright };
    default:
      return { view: "full", upright };
  }
}

function sizeOf(attrs: string): { width: number; height: number } | null {
  const width = Number(/\swidth="(\d+)"/.exec(attrs)?.[1]);
  const height = Number(/\sheight="(\d+)"/.exec(attrs)?.[1]);
  return width > 0 && height > 0 ? { width, height } : null;
}

// Ảnh trong bài bấm được (Enter/Space) để mở hộp xem lớn; tải lười để trang nhẹ.
const interactive = (attrs: string) =>
  `${attrs.replace(/\s(?:tabindex|role|loading|decoding)="[^"]*"/g, "")} tabindex="0" role="button" loading="lazy" decoding="async"`;

// `sizes`: kích thước đo trong trình duyệt theo src (xem trước của trình soạn); ảnh đã có width/height thì không dùng.
export function renderRichHtml(html: string, sizes?: ReadonlyMap<string, { width: number; height: number }>): string {
  const withMeasured = (raw: string) => {
    const attrs = raw.replace(/\s*\/$/, "");
    if (!sizes || sizeOf(attrs)) return attrs;
    const src = /\ssrc="([^"]*)"/.exec(attrs)?.[1];
    const size = src ? sizes.get(src.replaceAll("&amp;", "&")) : undefined;
    return size ? `${attrs} width="${size.width}" height="${size.height}"` : attrs;
  };
  return html
    .replace(
      YOUTUBE,
      (_, id: string) =>
        `<div class="embed-youtube"><iframe src="${YOUTUBE_EMBED_ORIGIN}/embed/${id}" title="Video YouTube" loading="lazy" ` +
        `sandbox="allow-scripts allow-same-origin allow-presentation allow-popups" ` +
        `allow="encrypted-media; picture-in-picture; fullscreen" referrerpolicy="strict-origin-when-cross-origin" allowfullscreen></iframe></div>`,
    )
    .replace(FIGURE_IMAGE, (_, layout: string, space: string, raw: string) => {
      const attrs = withMeasured(raw);
      const size = sizeOf(attrs);
      const { view, upright } = imageView(layout, imageShape(size?.width, size?.height));
      return `<figure class="img ${layout} show-${view}${upright ? " is-upright" : ""}">${space}<img${interactive(attrs)}>`;
    })
    .replace(GALLERY, (_, rest: string, inner: string) => {
      const images = (inner.match(IMG) ?? []).map((tag) => {
        const attrs = withMeasured(tag.slice(4, -1));
        const size = sizeOf(attrs);
        const ratio = size ? size.width / size.height : FALLBACK_RATIO;
        return `<img${interactive(attrs)} style="--ar:${ratio.toFixed(4)}">`;
      });
      return `<figure class="gallery"${rest}><div class="photo-rows">${images.join("")}</div>${inner.match(CAPTION)?.[0] ?? ""}</figure>`;
    })
    .replace(/<table\b[^>]*>/g, '<div class="table-scroll" role="region" aria-label="Bảng" tabindex="0"><table>')
    .replace(/<\/table>/g, "</table></div>");
}
