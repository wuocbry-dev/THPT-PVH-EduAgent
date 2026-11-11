import {
  POST_ALIGN_VALUES,
  POST_BLOCKS,
  POST_GALLERY_LAYOUTS,
  POST_TABLE_SPAN_MAX,
  YOUTUBE_ID,
  type MediaKind,
} from '@pvh/shared';
import sanitizeHtml from 'sanitize-html';

// Cho biết một URL có phải file do hệ thống lưu (StorageService.mediaKindOfUrl) và thuộc loại nào.
export type MediaKindOfUrl = (url: string) => MediaKind | null;

// Danh sách cho phép sinh từ POST_BLOCKS (@pvh/shared), nguồn duy nhất dùng chung với trình soạn web và AI Agent.
function mergeAllowed(field: 'tags' | 'classes'): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const block of POST_BLOCKS) {
    for (const [tag, values] of Object.entries(block[field] ?? {})) {
      out[tag] = [...new Set([...(out[tag] ?? []), ...values])];
    }
  }
  return out;
}

export const ALLOWED_ATTRIBUTES = mergeAllowed('tags');
export const ALLOWED_TAGS = Object.keys(ALLOWED_ATTRIBUTES);
export const ALLOWED_CLASSES = mergeAllowed('classes');

const ALIGN = new RegExp(`^(${POST_ALIGN_VALUES.join('|')})$`);
// Thẻ không thuộc danh sách cho phép: bị bỏ, giữ chữ bên trong (trừ script/style).
const UNWRAP = 'pvh-unwrap';

const span = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined;
  const n = Number(value);
  return Number.isInteger(n) && n >= 2 && n <= POST_TABLE_SPAN_MAX ? String(n) : undefined;
};

const withoutUndefined = (attribs: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(attribs).filter(([, v]) => v !== undefined)) as Record<string, string>;

// Chống XSS cho nội dung bài viết: chỉ giữ thẻ/thuộc tính/class trong danh sách cho phép.
// - style chỉ text-align (4 giá trị) trên p, h2–h4; class chỉ trong danh sách cố định; data-* chỉ data-media-id,
//   data-youtube-id, data-layout; không iframe, script, on*, javascript:.
// - <img> chỉ nhận ảnh, <video>/<source> chỉ nhận video của chính hệ thống (đúng host R2 hoặc API local).
// - YouTube chỉ là <div class="embed-youtube" data-youtube-id="<11 ký tự>">, trang xem tự dựng iframe từ id.
function options(mediaKindOfUrl: MediaKindOfUrl): sanitizeHtml.IOptions {
  const owns = (src: string | undefined, kind: MediaKind) => !!src && mediaKindOfUrl(src) === kind;
  return {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: ALLOWED_ATTRIBUTES,
    allowedClasses: ALLOWED_CLASSES,
    allowedStyles: Object.fromEntries(['p', 'h2', 'h3', 'h4'].map((t) => [t, { 'text-align': [ALIGN] }])),
    allowedSchemes: ['http', 'https', 'mailto'],
    allowedSchemesByTag: { img: ['http', 'https'], video: ['http', 'https'], source: ['http', 'https'] },
    allowProtocolRelative: false,
    // Thẻ không được phép bị bỏ cả nội dung bên trong nếu là script/style.
    disallowedTagsMode: 'discard',
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', { rel: 'noopener noreferrer nofollow' }),
      // Ảnh tải lười để trang bài có nhiều ảnh không nặng trên điện thoại.
      img: sanitizeHtml.simpleTransform('img', { loading: 'lazy', decoding: 'async' }),
      // Video luôn có nút điều khiển và chỉ tải phần đầu (siêu dữ liệu) cho tới khi người xem bấm phát.
      video: sanitizeHtml.simpleTransform('video', { controls: '', preload: 'metadata', playsinline: '' }),
      th: (tagName, attribs) => ({ tagName, attribs: withoutUndefined({ colspan: span(attribs.colspan), rowspan: span(attribs.rowspan) }) }),
      td: (tagName, attribs) => ({ tagName, attribs: withoutUndefined({ colspan: span(attribs.colspan), rowspan: span(attribs.rowspan) }) }),
      // data-layout chỉ có nghĩa với album (giá trị cố định).
      figure: (tagName, attribs) => {
        const gallery = (attribs.class ?? '').split(/\s+/).includes('gallery');
        const layout = gallery && (POST_GALLERY_LAYOUTS as readonly string[]).includes(attribs['data-layout'] ?? '') ? attribs['data-layout'] : undefined;
        return { tagName, attribs: withoutUndefined({ class: attribs.class, 'data-layout': gallery ? (layout ?? 'grid') : undefined }) };
      },
      // <div> chỉ được giữ đúng dạng khối YouTube có id hợp lệ; mọi div khác bị bỏ thẻ (giữ chữ bên trong).
      div: (_tagName, attribs) => {
        const id = attribs['data-youtube-id'] ?? '';
        return attribs.class?.trim() === 'embed-youtube' && YOUTUBE_ID.test(id)
          ? { tagName: 'div', attribs: { class: 'embed-youtube', 'data-youtube-id': id } }
          : { tagName: UNWRAP, attribs: {} as sanitizeHtml.Attributes };
      },
    },
    exclusiveFilter: (frame) => {
      if (frame.tag === 'img') return !owns(frame.attribs.src, 'IMAGE');
      if (frame.tag === 'source') return !owns(frame.attribs.src, 'VIDEO');
      // <video src> phải trỏ tới video của hệ thống; <video> không có src thì dựa vào các <source> bên trong.
      if (frame.tag === 'video') return !!frame.attribs.src && !owns(frame.attribs.src, 'VIDEO');
      // Khối YouTube không chứa gì bên trong.
      if (frame.tag === 'div') return frame.text.trim() !== '';
      return false;
    },
  };
}

export function sanitizeContent(html: string, mediaKindOfUrl: MediaKindOfUrl): string {
  const out = sanitizeHtml(html, options(mediaKindOfUrl)).trim();
  return (
    out
      // <video> không còn nguồn nào (src hoặc <source> đều bị loại) thì bỏ hẳn.
      .replace(/<video\b(?![^>]*\bsrc=)[^>]*>\s*<\/video>/gi, '')
      // Khối ảnh/video/album không còn ảnh, video nào (media bị loại) thì bỏ cả khung và chú thích.
      .replace(/<figure\b[^>]*>(\s*<figcaption>[\s\S]*?<\/figcaption>)?\s*<\/figure>/gi, '')
  );
}

// Văn bản thuần (tóm tắt, tên chuyên mục): bỏ hết thẻ HTML.
export function stripHtml(text: string): string {
  return sanitizeHtml(text, { allowedTags: [], allowedAttributes: {} })
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .trim();
}

// Bài không có chữ, ảnh, video, bảng hay video YouTube coi như rỗng.
export function isBlankContent(html: string): boolean {
  return !/<(img|video|table|hr)\b|class="embed-youtube"/i.test(html) && stripHtml(html).replace(/\s+/g, '') === '';
}
