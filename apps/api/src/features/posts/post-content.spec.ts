import type { MediaKind } from '@pvh/shared';
import { collectMediaRefs, mediaIdsInContent, normalizePostHtml, PostContentError, type ResolvedMedia } from './post-content.js';

const CDN = 'https://cdn.pvh.edu.vn';
const KEY = '0b9c1d5e-1111-4222-8333-444455556666';
const keyFromUrl = (url: string) => (url.startsWith(`${CDN}/`) ? url.slice(CDN.length + 1) : null);
const media = (entries: [string, MediaKind][]) =>
  new Map<string, ResolvedMedia>(entries.map(([id, kind]) => [id, { kind, url: `${CDN}/${id}-${kind}.bin` }]));
const normalize = (html: string, m = media([['1', 'IMAGE'], ['2', 'IMAGE'], ['3', 'VIDEO']]), idOfKey = new Map<string, string>()) =>
  normalizePostHtml(html, { media: m, idOfKey, keyFromUrl, title: 'Tuần lễ đọc sách' });

describe('collectMediaRefs', () => {
  it('lấy id từ data-media-id và khoá từ src cũ trỏ vào kho', () => {
    const refs = collectMediaRefs(
      `<img data-media-id="5" src="x"><video data-media-id="6"></video><img src="${CDN}/${KEY}.png"><img src="https://evil.example/a.png">`,
      keyFromUrl,
    );
    expect(refs).toEqual({ ids: ['5', '6'], keys: [`${KEY}.png`] });
    expect(mediaIdsInContent('<img data-media-id="5"><img data-media-id="abc">')).toEqual(['5']);
  });
});

describe('normalizePostHtml – server dựng URL từ id, chuẩn hoá khối', () => {
  it('đặt src từ id (bỏ src client gửi), giữ data-media-id', () => {
    const out = normalize('<figure class="img img-center"><img data-media-id="1" src="https://evil.example/x.png" alt="A"></figure>');
    expect(out).toContain(`src="${CDN}/1-IMAGE.bin"`);
    expect(out).toContain('data-media-id="1"');
    expect(out).not.toContain('evil.example');
  });

  it('ảnh cũ chỉ có src thuộc kho được đổi ra id', () => {
    const out = normalize(`<img src="${CDN}/${KEY}.png">`, media([['9', 'IMAGE']]), new Map([[`${KEY}.png`, '9']]));
    expect(out).toContain('data-media-id="9"');
  });

  it('id lạ, id sai định dạng hoặc sai loại bị báo lỗi tiếng Việt (không âm thầm bỏ)', () => {
    expect(() => normalize('<img data-media-id="77">')).toThrow(PostContentError);
    expect(() => normalize('<img data-media-id="1 OR 1=1">')).toThrow(/không hợp lệ/);
    expect(() => normalize('<img data-media-id="3">')).toThrow(/là video/);
    expect(() => normalize('<video data-media-id="1"></video>')).toThrow(/là ảnh/);
  });

  it('alt mặc định: chú thích của khối, không có thì tiêu đề bài; album đánh số ảnh', () => {
    expect(normalize('<figure class="img img-full"><img data-media-id="1"><figcaption> Lễ  khai mạc </figcaption></figure>')).toContain('alt="Lễ khai mạc"');
    expect(normalize('<figure class="img img-full"><img data-media-id="1" alt=""></figure>')).toContain('alt="Tuần lễ đọc sách"');
    const gallery = normalize('<figure class="gallery"><img data-media-id="1"><img data-media-id="2"><figcaption>Hình ảnh</figcaption></figure>');
    expect(gallery).toContain('alt="Hình ảnh – ảnh 1"');
    expect(gallery).toContain('alt="Hình ảnh – ảnh 2"');
    expect(gallery).toContain('data-layout="grid"');
  });

  it('album 1 ảnh thành khối ảnh thường; quá 20 ảnh bị từ chối', () => {
    expect(normalize('<figure class="gallery" data-layout="grid"><img data-media-id="1"></figure>')).toContain('class="img img-center"');
    const many = media(Array.from({ length: 21 }, (_, i) => [String(i + 1), 'IMAGE'] as [string, MediaKind]));
    const html = `<figure class="gallery">${Array.from({ length: 21 }, (_, i) => `<img data-media-id="${i + 1}">`).join('')}</figure>`;
    expect(() => normalize(html, many)).toThrow(/tối đa 20/);
  });

  it('bảng: hàng tiêu đề (toàn th) chuyển vào thead, bỏ colgroup và style của trình soạn', () => {
    const out = normalize(
      '<table style="min-width: 50px"><colgroup><col style="min-width:25px"></colgroup><tbody><tr><th><p>A</p></th><th><p>B</p></th></tr><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>',
    );
    expect(out).toBe('<table><thead><tr><th><p>A</p></th><th><p>B</p></th></tr></thead><tbody><tr><td><p>1</p></td><td><p>2</p></td></tr></tbody></table>');
  });

  it('khối YouTube bị làm rỗng, chỉ giữ class và id', () => {
    expect(normalize('<div class="embed-youtube" data-youtube-id="dQw4w9WgXcQ" onclick="x"><iframe src="https://evil"></iframe>chữ</div>')).toBe(
      '<div class="embed-youtube" data-youtube-id="dQw4w9WgXcQ"></div>',
    );
  });
});
