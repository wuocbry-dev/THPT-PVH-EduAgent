import { POST_GALLERY_MAX, POST_GALLERY_MIN, type MediaKind } from '@pvh/shared';
import { Element, isTag, type Document } from 'domhandler';
import { DomUtils, parseDocument } from 'htmlparser2';

// Bước 30 – chuẩn hoá nội dung bài trước khi lọc (sanitizeContent). Hàm thuần (không đụng CSDL/kho) để test được.
// Một đường duy nhất cho web và AI: PostsService.saveDraft gọi collectMediaRefs → kiểm tra media → normalizePostHtml →
// sanitizeContent.

const MEDIA_ID = /^\d{1,18}$/;
const MEDIA_TAGS = new Set(['img', 'video', 'source']);

export interface ResolvedMedia {
  kind: MediaKind;
  // URL tuyệt đối để nhúng vào nội dung (StorageService.contentUrl).
  url: string;
}

export interface MediaRefs {
  // Id trong data-media-id (theo thứ tự xuất hiện).
  ids: string[];
  // Khoá object của các thẻ ảnh/video cũ chỉ có src (nội dung trước bước 30) để đổi ngược ra id.
  keys: string[];
}

const elements = (root: Document | Element, name: string) =>
  DomUtils.findAll((el) => el.name === name, root.children);
const classes = (el: Element) => (el.attribs.class ?? '').split(/\s+/).filter(Boolean);

// Tham chiếu media trong nội dung: data-media-id, hoặc src trỏ vào kho của hệ thống (nội dung cũ).
export function collectMediaRefs(html: string, keyFromUrl: (url: string) => string | null): MediaRefs {
  const doc = parseDocument(html);
  const ids: string[] = [];
  const keys: string[] = [];
  for (const el of DomUtils.findAll((e) => MEDIA_TAGS.has(e.name), doc.children)) {
    const id = el.attribs['data-media-id'];
    if (id !== undefined) {
      if (!ids.includes(id)) ids.push(id);
      continue;
    }
    const key = el.attribs.src ? keyFromUrl(el.attribs.src) : null;
    if (key && !keys.includes(key)) keys.push(key);
  }
  return { ids, keys };
}

export interface NormalizeOptions {
  // Media đã được kiểm tra (READY, được phép dùng) theo id.
  media: ReadonlyMap<string, ResolvedMedia>;
  // Id của khoá object (nội dung cũ chỉ có src).
  idOfKey: ReadonlyMap<string, string>;
  keyFromUrl: (url: string) => string | null;
  // alt mặc định khi ảnh không có alt và không có chú thích.
  title: string;
}

export class PostContentError extends Error {}

const KIND_NAME: Record<MediaKind, string> = { IMAGE: 'ảnh', VIDEO: 'video', DOCUMENT: 'tệp đính kèm' };

// Dựng lại nội dung theo đúng cú pháp khối (POST_BLOCKS). Ném PostContentError (thông báo tiếng Việt) nếu sai.
export function normalizePostHtml(html: string, opts: NormalizeOptions): string {
  const doc = parseDocument(html);

  // 1. Media: server dựng src từ id; id không hợp lệ/sai loại thì báo lỗi.
  for (const el of DomUtils.findAll((e) => MEDIA_TAGS.has(e.name), doc.children)) {
    let id: string | undefined = el.attribs['data-media-id'];
    if (id === undefined && el.attribs.src) {
      const key = opts.keyFromUrl(el.attribs.src);
      id = key ? opts.idOfKey.get(key) : undefined;
      // src ngoài kho của hệ thống: để bộ lọc loại bỏ như trước.
      if (id === undefined) continue;
    }
    if (id === undefined) continue;
    if (!MEDIA_ID.test(id)) throw new PostContentError(`Mã media "${id.slice(0, 20)}" không hợp lệ`);
    const media = opts.media.get(id);
    if (!media) throw new PostContentError(`Không dùng được media mã ${id}`);
    const want: MediaKind = el.name === 'img' ? 'IMAGE' : 'VIDEO';
    if (media.kind !== want) {
      throw new PostContentError(`Media mã ${id} là ${KIND_NAME[media.kind]}, không đặt được vào khối ${KIND_NAME[want]}`);
    }
    el.attribs['data-media-id'] = id;
    el.attribs.src = media.url;
  }
  // Bước 50: kích thước ảnh không lưu trong nội dung (luôn lấy từ kho lúc đọc, `withImageSizes`).
  for (const img of elements(doc, 'img')) {
    delete img.attribs.width;
    delete img.attribs.height;
  }

  // 2. Album: 2–20 ảnh; một ảnh thì thành khối ảnh thường.
  for (const fig of elements(doc, 'figure')) {
    if (!classes(fig).includes('gallery')) continue;
    const count = elements(fig, 'img').length;
    if (count > POST_GALLERY_MAX) throw new PostContentError(`Album ảnh tối đa ${POST_GALLERY_MAX} ảnh (đang có ${count})`);
    if (count < POST_GALLERY_MIN) {
      fig.attribs.class = 'img img-center';
      delete fig.attribs['data-layout'];
    } else {
      fig.attribs['data-layout'] = 'grid';
    }
  }

  // 3. alt bắt buộc: mặc định là chú thích của khối, không có thì tiêu đề bài.
  for (const img of elements(doc, 'img')) {
    if ((img.attribs.alt ?? '').trim() !== '') continue;
    const fig = img.parent && isTag(img.parent) && img.parent.name === 'figure' ? img.parent : null;
    const caption = fig ? elements(fig, 'figcaption')[0] : undefined;
    const text = (caption ? DomUtils.textContent(caption) : '').replace(/\s+/g, ' ').trim() || opts.title;
    const gallery = fig && classes(fig).includes('gallery');
    img.attribs.alt = gallery ? `${text} – ảnh ${elements(fig, 'img').indexOf(img) + 1}` : text;
  }

  // 4. Bảng: hàng tiêu đề nằm trong <thead>, các hàng còn lại trong <tbody> (trình soạn web xuất th trong tbody).
  for (const table of elements(doc, 'table')) normalizeTable(table);

  // 5. Khối YouTube không chứa gì bên trong (trang xem tự dựng iframe từ id).
  for (const div of elements(doc, 'div')) {
    if (classes(div).includes('embed-youtube')) {
      for (const child of div.children.slice()) DomUtils.removeElement(child);
      div.attribs = { class: 'embed-youtube', 'data-youtube-id': div.attribs['data-youtube-id'] ?? '' };
    }
  }

  return DomUtils.getOuterHTML(doc.children, { encodeEntities: 'utf8' });
}

function normalizeTable(table: Element): void {
  // Bỏ colgroup/col (độ rộng cột của trình soạn), gom mọi hàng theo thứ tự.
  const rows: Element[] = [];
  let thead: Element | undefined;
  for (const child of table.children.filter(isTag)) {
    if (child.name === 'thead') thead = child;
    if (child.name === 'tr') rows.push(child);
    else if (child.name === 'tbody' || child.name === 'tfoot') rows.push(...child.children.filter(isTag).filter((r) => r.name === 'tr'));
  }
  const headRows = thead ? thead.children.filter(isTag).filter((r) => r.name === 'tr') : [];
  if (headRows.length === 0 && rows.length > 0) {
    const first = rows[0];
    const cells = first.children.filter(isTag);
    if (cells.length > 0 && cells.every((c) => c.name === 'th')) headRows.push(rows.shift()!);
  }
  for (const child of table.children.slice()) DomUtils.removeElement(child);
  const append = (parent: Element, child: Element) => DomUtils.appendChild(parent, child);
  if (headRows.length > 0) {
    const head = new Element('thead', {});
    for (const r of headRows) append(head, detach(r));
    append(table, head);
  }
  if (rows.length > 0) {
    const body = new Element('tbody', {});
    for (const r of rows) append(body, detach(r));
    append(table, body);
  }
  table.attribs = {};
}

function detach(el: Element): Element {
  DomUtils.removeElement(el);
  return el;
}

export interface ImageSizeLookup {
  byId: ReadonlyMap<string, { width: number; height: number }>;
  byKey: ReadonlyMap<string, { width: number; height: number }>;
}

// Bước 50 – chỉ dùng lúc ĐỌC để hiển thị (không bao giờ lưu kết quả): mỗi <img> nhận width/height của ảnh trong kho, tra
// theo data-media-id, nội dung cũ chỉ có src thì theo khoá object. Ảnh không tra được giữ nguyên (kể cả width/height cũ).
export function withImageSizes(html: string, sizes: ImageSizeLookup, keyFromUrl: (url: string) => string | null): string {
  const doc = parseDocument(html);
  let changed = false;
  for (const img of elements(doc, 'img')) {
    const id = img.attribs['data-media-id'];
    const key = id === undefined && img.attribs.src ? keyFromUrl(img.attribs.src) : null;
    const size = id !== undefined ? sizes.byId.get(id) : key ? sizes.byKey.get(key) : undefined;
    if (!size) continue;
    img.attribs.width = String(size.width);
    img.attribs.height = String(size.height);
    changed = true;
  }
  return changed ? DomUtils.getOuterHTML(doc.children, { encodeEntities: 'utf8' }) : html;
}

// Id media được dùng trong nội dung đã lưu (để biết media nào "đã thuộc bài" khi sửa).
export function mediaIdsInContent(html: string): string[] {
  return collectMediaRefs(html, () => null).ids.filter((id) => MEDIA_ID.test(id));
}
