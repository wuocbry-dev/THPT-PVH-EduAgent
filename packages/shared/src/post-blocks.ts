// Bước 30 – các khối nội dung của bài viết. Đây là NGUỒN DUY NHẤT cho ba nơi:
//   1. bộ lọc server (apps/api/src/common/utils/sanitize-content.ts): thẻ, thuộc tính, class được phép;
//   2. trình soạn web (apps/web/src/features/posts/components/editor-blocks.ts): mỗi khối một nút trên thanh công cụ;
//   3. mô tả tool AI + system prompt (apps/api/src/features/posts/post-blocks-prompt.ts).
// Thêm khối mới phải sửa đủ ba nơi: thiếu nơi nào thì build (web) hoặc unit test (api) đỏ.

export const POST_BLOCK_KEYS = [
  'paragraph',
  'heading',
  'inline',
  'list',
  'quote',
  'link',
  'align',
  'divider',
  'callout',
  'table',
  'image',
  'gallery',
  'video',
  'youtube',
] as const;
export type PostBlockKey = (typeof POST_BLOCK_KEYS)[number];

export interface PostBlockSpec {
  key: PostBlockKey;
  // Tên tiếng Việt (nút trên thanh công cụ, mô tả cho AI).
  label: string;
  // Cách dùng ngắn gọn (cho AI và người soạn).
  hint: string;
  // HTML chuẩn của khối. Media viết bằng tham chiếu data-media-id, server tự dựng URL.
  example: string;
  // Thẻ → thuộc tính được phép.
  tags: Readonly<Record<string, readonly string[]>>;
  // Thẻ → class được phép (class khác bị bỏ).
  classes?: Readonly<Record<string, readonly string[]>>;
}

export const POST_ALIGN_VALUES = ['left', 'center', 'right', 'justify'] as const;
export type PostAlign = (typeof POST_ALIGN_VALUES)[number];

// Bước 50: `img-auto` (mặc định cho ảnh mới) – trang xem chọn bố cục theo kích thước thật của ảnh (ngang → rộng hết khung,
// vuông → giữa, dọc → bên cạnh chữ); `img-side` – ảnh một bên, chữ chảy cạnh (điện thoại: giữa, giới hạn chiều cao).
export const POST_IMAGE_LAYOUTS = ['img-auto', 'img-full', 'img-center', 'img-small', 'img-side'] as const;
export type PostImageLayout = (typeof POST_IMAGE_LAYOUTS)[number];
export const POST_IMAGE_DEFAULT_LAYOUT: PostImageLayout = 'img-auto';
export const POST_IMAGE_LAYOUT_NAMES: Record<PostImageLayout, string> = {
  'img-auto': 'Tự động',
  'img-side': 'Bên cạnh chữ',
  'img-full': 'Rộng hết khung',
  'img-center': 'Giữa, vừa phải',
  'img-small': 'Nhỏ',
};

export const POST_CALLOUT_TONES = ['callout-info', 'callout-note'] as const;
export type PostCalloutTone = (typeof POST_CALLOUT_TONES)[number];

export const POST_GALLERY_MIN = 2;
export const POST_GALLERY_MAX = 20;
export const POST_GALLERY_LAYOUTS = ['grid'] as const;
export const POST_TABLE_SPAN_MAX = 10;

// Thuộc tính data-* duy nhất được giữ trong nội dung bài.
export const POST_DATA_ATTRIBUTES = ['data-media-id', 'data-youtube-id', 'data-layout'] as const;

export const YOUTUBE_ID = /^[A-Za-z0-9_-]{11}$/;

const ALIGNABLE = ['p', 'h2', 'h3', 'h4'] as const;

export const POST_BLOCKS: readonly PostBlockSpec[] = [
  {
    key: 'paragraph',
    label: 'Đoạn văn',
    hint: 'Mỗi đoạn một thẻ <p>; xuống dòng trong đoạn dùng <br>.',
    example: '<p>Sáng 20/4, trường tổ chức lễ phát động Tuần lễ đọc sách.<br>Mời quý thầy cô và các em tham gia.</p>',
    tags: { p: [], br: [] },
  },
  {
    key: 'heading',
    label: 'Tiêu đề mục',
    hint: '<h2> cho mục lớn (có thể đánh số "1. …"), <h3> cho mục con, <h4> cho ý nhỏ. Không dùng <h1> (đã là tiêu đề bài).',
    example: '<h2>1. Mục đích</h2><h3>1.1. Đối với học sinh</h3><h4>Ghi chú</h4>',
    tags: { h2: [], h3: [], h4: [] },
  },
  {
    key: 'inline',
    label: 'Đậm, nghiêng, gạch chân, gạch ngang',
    hint: '<strong> in đậm (ví dụ nhãn "Thời gian:"), <em> nghiêng, <u> gạch chân, <s> gạch ngang.',
    example: '<p><strong>Thời gian:</strong> <em>từ 20/4 đến 27/4</em>, <u>bắt buộc</u>, <s>đã huỷ</s></p>',
    tags: { strong: [], b: [], em: [], i: [], u: [], s: [] },
  },
  {
    key: 'list',
    label: 'Danh sách',
    hint: '<ul> danh sách chấm, <ol> danh sách số; lồng danh sách con bên trong <li>.',
    example: '<ul><li>Giải Nhất<ul><li>1 giải</li></ul></li><li>Giải Nhì</li></ul><ol><li>Đăng ký</li><li>Nộp bài</li></ol>',
    tags: { ul: [], ol: [], li: [] },
  },
  {
    key: 'quote',
    label: 'Trích dẫn',
    hint: '<blockquote> chứa một hoặc vài đoạn <p>.',
    example: '<blockquote><p>Sách là ngọn đèn sáng bất diệt của trí tuệ con người.</p></blockquote>',
    tags: { blockquote: [] },
  },
  {
    key: 'link',
    label: 'Liên kết',
    hint: '<a href="https://…">chữ</a>; chỉ http, https, mailto. Server tự thêm rel="noopener noreferrer nofollow".',
    example: '<p>Xem thể lệ tại <a href="https://example.edu.vn/the-le">trang thể lệ</a>.</p>',
    tags: { a: ['href', 'title', 'target', 'rel'] },
  },
  {
    key: 'align',
    label: 'Căn chữ',
    hint: 'style="text-align:left|center|right|justify" trên <p>, <h2>, <h3>, <h4>; không dùng style nào khác.',
    example: '<p style="text-align:center"><strong><em>Hãy cùng đọc sách mỗi ngày!</em></strong></p>',
    tags: Object.fromEntries(ALIGNABLE.map((t) => [t, ['style']])),
  },
  {
    key: 'divider',
    label: 'Đường phân cách',
    hint: '<hr> để ngăn các phần lớn của bài.',
    example: '<hr>',
    tags: { hr: [] },
  },
  {
    key: 'callout',
    label: 'Hộp nổi bật',
    hint: '<aside class="callout callout-info"> cho thông tin chính (thời gian, địa điểm, đối tượng) hoặc callout-note cho lưu ý, lời kêu gọi.',
    example: '<aside class="callout callout-info"><p><strong>Thời gian:</strong> 20/4 – 27/4</p><p><strong>Địa điểm:</strong> Thư viện trường</p></aside>',
    tags: { aside: ['class'] },
    classes: { aside: ['callout', ...POST_CALLOUT_TONES] },
  },
  {
    key: 'table',
    label: 'Bảng',
    hint: `<table> có <thead> (hàng tiêu đề <th>) và <tbody> (<td>); colspan/rowspan tối đa ${POST_TABLE_SPAN_MAX}. Chỉ đưa số liệu người dùng cung cấp.`,
    example:
      '<table><thead><tr><th>Hạng mục</th><th>Điểm</th></tr></thead><tbody><tr><td>Nội dung</td><td>5</td></tr><tr><td>Hình thức</td><td>3</td></tr></tbody></table>',
    tags: {
      table: [],
      thead: [],
      tbody: [],
      tr: [],
      th: ['colspan', 'rowspan'],
      td: ['colspan', 'rowspan'],
    },
  },
  {
    key: 'image',
    label: 'Ảnh có chú thích',
    hint: '<figure class="img img-auto"><img data-media-id="…" alt="mô tả ảnh"><figcaption>chú thích</figcaption></figure>; figcaption tuỳ chọn, đặt ảnh xen giữa các đoạn đúng chỗ cần. Luôn dùng img-auto (trang tự căn theo kích thước thật của ảnh); chỉ dùng img-full|img-center|img-small|img-side khi người dùng nói rõ.',
    example:
      '<figure class="img img-auto"><img data-media-id="12" alt="Học sinh đọc sách tại thư viện"><figcaption>Học sinh đọc sách tại thư viện</figcaption></figure>',
    tags: {
      figure: ['class', 'data-layout'],
      figcaption: [],
      img: ['src', 'alt', 'title', 'width', 'height', 'loading', 'decoding', 'data-media-id'],
    },
    classes: { figure: ['img', ...POST_IMAGE_LAYOUTS] },
  },
  {
    key: 'gallery',
    label: 'Album ảnh',
    hint: `<figure class="gallery" data-layout="grid"> chứa ${POST_GALLERY_MIN}–${POST_GALLERY_MAX} thẻ <img data-media-id="…" alt="…"> và một <figcaption> chung (tuỳ chọn).`,
    example:
      '<figure class="gallery" data-layout="grid"><img data-media-id="13" alt="Ảnh 1"><img data-media-id="14" alt="Ảnh 2"><figcaption>Một số hình ảnh của buổi lễ</figcaption></figure>',
    tags: { figure: ['class', 'data-layout'], figcaption: [], img: ['src', 'alt', 'data-media-id'] },
    classes: { figure: ['gallery'] },
  },
  {
    key: 'video',
    label: 'Video tải lên',
    hint: '<figure class="video"><video data-media-id="…"></video><figcaption>chú thích</figcaption></figure> với video người dùng đã gửi.',
    example: '<figure class="video"><video data-media-id="15"></video><figcaption>Video toàn cảnh buổi lễ</figcaption></figure>',
    tags: {
      figure: ['class'],
      figcaption: [],
      video: ['src', 'controls', 'preload', 'width', 'height', 'playsinline', 'data-media-id'],
      source: ['src', 'type'],
    },
    classes: { figure: ['video'] },
  },
  {
    key: 'youtube',
    label: 'Video YouTube',
    hint: '<div class="embed-youtube" data-youtube-id="<11 ký tự>"></div> với id lấy từ link youtube.com/youtu.be người dùng gửi. Không dùng <iframe>.',
    example: '<div class="embed-youtube" data-youtube-id="dQw4w9WgXcQ"></div>',
    tags: { div: ['class', 'data-youtube-id'] },
    classes: { div: ['embed-youtube'] },
  },
];

export const postBlock = (key: PostBlockKey): PostBlockSpec => POST_BLOCKS.find((b) => b.key === key)!;

// Id video YouTube từ link người dùng dán (youtube.com/watch?v=, /shorts/, /embed/, /live/, youtu.be/). Chỉ nhận đúng
// tên miền YouTube; null nếu không phải link YouTube hợp lệ.
export function youtubeIdFromUrl(input: string): string | null {
  const raw = input.trim();
  if (YOUTUBE_ID.test(raw)) return raw;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  const host = url.hostname.toLowerCase();
  let id: string | null = null;
  if (host === 'youtu.be') {
    id = url.pathname.split('/')[1] ?? null;
  } else if (['youtube.com', 'www.youtube.com', 'm.youtube.com'].includes(host)) {
    if (url.pathname === '/watch') id = url.searchParams.get('v');
    else {
      const m = /^\/(?:shorts|embed|live)\/([^/]+)/.exec(url.pathname);
      id = m?.[1] ?? null;
    }
  }
  return id && YOUTUBE_ID.test(id) ? id : null;
}

// ───────────────────────────── Tệp đính kèm của bài ─────────────────────────────

export const POST_ATTACHMENTS_MAX = 10;
export const POST_ATTACHMENT_NAME_MAX = 150;

export interface PostAttachmentDto {
  mediaId: string;
  name: string;
  mimeType: string;
  size: number;
}

export interface PostAttachmentInput {
  mediaId: string;
  // Tên hiển thị; bỏ trống thì server đặt tên mặc định.
  name?: string | null;
}

// Tên tệp an toàn để hiển thị/tải về: bỏ ký tự điều khiển, dấu đường dẫn, ký tự HTML; giữ tiếng Việt.
export function cleanAttachmentName(name: string): string {
  return Array.from(name.normalize('NFC'), (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch))
    .join('')
    .replace(/[\\/<>:"|?*`]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, POST_ATTACHMENT_NAME_MAX);
}
