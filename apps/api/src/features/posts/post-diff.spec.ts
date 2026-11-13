import { describe, expect, it } from 'vitest';
import { blockText, diffBlocks, revisionMediaIds, topLevelBlocks } from './post-diff.js';

describe('post-diff (bước 36)', () => {
  it('tách khối cấp cao nhất, giữ khối lồng nhau và thẻ đơn', () => {
    const html = '<p>Một <strong>hai</strong></p><ul><li>a</li><li>b</li></ul><hr><figure><img src="x" data-media-id="7"><figcaption>Chú thích</figcaption></figure>';
    expect(topLevelBlocks(html)).toEqual([
      '<p>Một <strong>hai</strong></p>',
      '<ul><li>a</li><li>b</li></ul>',
      '<hr>',
      '<figure><img src="x" data-media-id="7"><figcaption>Chú thích</figcaption></figure>',
    ]);
  });

  it('chữ thuần của khối; khối chỉ có ảnh/video/YouTube được mô tả', () => {
    expect(blockText('<p>Xin   <em>chào</em></p>')).toBe('Xin chào');
    expect(blockText('<figure><img src="x" data-media-id="12"></figure>')).toBe('[Ảnh #12]');
    expect(blockText('<video src="v" data-media-id="3"></video>')).toBe('[Video #3]');
    expect(blockText('<div data-youtube-id="abcDEF12345"></div>')).toBe('[YouTube abcDEF12345]');
  });

  it('khác biệt theo đoạn: giữ nguyên, sửa (bỏ + thêm), thêm cuối', () => {
    const from = '<p>Mở đầu</p><p>Lễ khai giảng ngày 5/9</p><p>Kết</p>';
    const to = '<p>Mở đầu</p><p>Lễ khai giảng ngày 6/9</p><p>Kết</p><p>Phụ lục</p>';
    expect(diffBlocks(from, to)).toEqual([
      { kind: 'same', text: 'Mở đầu' },
      { kind: 'removed', text: 'Lễ khai giảng ngày 5/9' },
      { kind: 'added', text: 'Lễ khai giảng ngày 6/9' },
      { kind: 'same', text: 'Kết' },
      { kind: 'added', text: 'Phụ lục' },
    ]);
  });

  it('hai bản giống nhau → mọi đoạn giữ nguyên; bản rỗng → toàn bộ là thêm', () => {
    expect(diffBlocks('<p>A</p><p>B</p>', '<p>A</p><p>B</p>').every((b) => b.kind === 'same')).toBe(true);
    expect(diffBlocks('', '<p>A</p>')).toEqual([{ kind: 'added', text: 'A' }]);
  });

  it('id media của phiên bản: trong nội dung và tệp đính kèm, không trùng', () => {
    expect(revisionMediaIds('<img data-media-id="5"><img data-media-id="5"><video data-media-id="9">', [{ mediaId: '20' }, { mediaId: '9' }])).toEqual([
      '5',
      '9',
      '20',
    ]);
  });
});
