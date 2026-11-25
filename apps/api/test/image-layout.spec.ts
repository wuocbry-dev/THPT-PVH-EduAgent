// Bước 50 – hàm thuần bố cục ảnh (@pvh/shared) và dựng HTML hiển thị bài (apps/web, renderRichHtml).
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  arrangeMosaic,
  fitMode,
  imageRatio,
  imageShape,
  MOSAIC_COLUMNS,
  MOSAIC_ROWS,
  MOSAIC_TILE_AREA,
  mosaicTemplate,
  type ImageShape,
} from '@pvh/shared';

// render-rich-html.ts nằm ở apps/web: nạp động theo đường dẫn vì tsc của api không nhận tệp ngoài rootDir.
type Render = (html: string, sizes?: ReadonlyMap<string, { width: number; height: number }>) => string;
let renderRichHtml: Render;
beforeAll(async () => {
  const file = resolve(import.meta.dirname, '../../web/src/features/posts/components/view/render-rich-html.ts');
  ({ renderRichHtml } = (await import(pathToFileURL(file).href)) as { renderRichHtml: Render });
});

describe('imageShape – ngưỡng 1,2 và 1,5', () => {
  it.each<[number, number, ImageShape]>([
    [1200, 1000, 'landscape'],
    [1199, 1000, 'square'],
    [1000, 1000, 'square'],
    [1000, 1199, 'square'],
    [1000, 1200, 'portrait'],
    [1000, 1499, 'portrait'],
    [1000, 1500, 'tall'],
    [500, 2000, 'tall'],
  ])('%i × %i → %s', (w, h, shape) => expect(imageShape(w, h)).toBe(shape));

  it('thiếu hoặc sai kích thước → unknown', () => {
    expect(imageShape(null, 100)).toBe('unknown');
    expect(imageShape(100, undefined)).toBe('unknown');
    expect(imageShape(0, 100)).toBe('unknown');
    expect(imageRatio(null, 1)).toBeNull();
  });
});

describe('fitMode', () => {
  it('gần khung → cover; ảnh dọc trong khung ngang hoặc ảnh toàn cảnh trong khung vuông → contain', () => {
    expect(fitMode(16 / 9, 16 / 9)).toBe('cover');
    expect(fitMode(4 / 3, 16 / 9)).toBe('cover');
    expect(fitMode(3 / 4, 16 / 9)).toBe('contain');
    expect(fitMode(9 / 16, 4 / 3)).toBe('contain');
    expect(fitMode(16 / 9, 1)).toBe('cover');
    expect(fitMode(3, 1)).toBe('contain');
    expect(fitMode(null, 16 / 9)).toBe('cover');
  });
});

describe('mosaicTemplate – lấp kín 4 × 2, không ô trống', () => {
  it.each([1, 2, 3, 4, 5, 6, 7, 8])('%i ảnh', (n) => {
    const tiles = mosaicTemplate(n);
    expect(tiles).toHaveLength(Math.min(n, 5));
    expect(tiles.reduce((sum, t) => sum + MOSAIC_TILE_AREA[t], 0)).toBe(MOSAIC_COLUMNS * MOSAIC_ROWS);
  });

  it('khuôn theo số ảnh', () => {
    expect(mosaicTemplate(0)).toEqual([]);
    expect(mosaicTemplate(1)).toEqual(['full']);
    expect(mosaicTemplate(2)).toEqual(['big', 'big']);
    expect(mosaicTemplate(3)).toEqual(['big', 'wide', 'wide']);
    expect(mosaicTemplate(4)).toEqual(['big', 'small', 'small', 'wide']);
    expect(mosaicTemplate(5)).toEqual(['big', 'small', 'small', 'small', 'small']);
  });

  it('ảnh dọc ưu tiên vào ô lớn, ảnh còn lại giữ thứ tự', () => {
    const items = [
      { id: 'a', shape: 'landscape' },
      { id: 'b', shape: 'landscape' },
      { id: 'c', shape: 'tall' },
      { id: 'd', shape: 'square' },
    ] as const;
    const placed = arrangeMosaic(items, (i) => i.shape);
    expect(placed.map((p) => `${p.item.id}:${p.tile}`)).toEqual(['c:big', 'a:small', 'b:small', 'd:wide']);
    expect(arrangeMosaic([...items, ...items], (i) => i.shape)).toHaveLength(5);
  });
});

describe('renderRichHtml – bố cục ảnh theo kích thước thật', () => {
  const fig = (layout: string, size = '') => `<figure class="img ${layout}"><img src="/a.png" alt="A"${size}></figure>`;

  it('img-auto: ngang/không rõ → rộng hết khung, vuông → giữa, dọc → bên cạnh chữ', () => {
    expect(renderRichHtml(fig('img-auto', ' width="1600" height="900"'))).toContain('class="img img-auto show-full"');
    expect(renderRichHtml(fig('img-auto'))).toContain('class="img img-auto show-full"');
    expect(renderRichHtml(fig('img-auto', ' width="1000" height="1000"'))).toContain('class="img img-auto show-center"');
    expect(renderRichHtml(fig('img-auto', ' width="900" height="1600"'))).toContain('class="img img-auto show-side is-upright"');
  });

  it('kiểu chọn tay giữ nguyên; ảnh dọc ở kiểu cũ được đánh dấu để giới hạn chiều cao', () => {
    expect(renderRichHtml(fig('img-side', ' width="1600" height="900"'))).toContain('show-side"');
    expect(renderRichHtml(fig('img-full', ' width="900" height="1600"'))).toContain('class="img img-full show-full is-upright"');
    expect(renderRichHtml(fig('img-small'))).toContain('class="img img-small show-small"');
  });

  it('ảnh bấm được để xem lớn, tải lười', () => {
    expect(renderRichHtml(fig('img-auto'))).toContain('tabindex="0" role="button" loading="lazy" decoding="async"');
  });

  it('album: hàng đều theo tỉ lệ thật (--ar), thiếu kích thước thì 4:3, chú thích nằm ngoài hàng', () => {
    const out = renderRichHtml(
      '<figure class="gallery" data-layout="grid"><img src="/a.png" alt="1" width="900" height="1600"><img src="/b.png" alt="2"><figcaption>Lễ</figcaption></figure>',
    );
    expect(out).toContain('<figure class="gallery" data-layout="grid"><div class="photo-rows">');
    expect(out).toContain('style="--ar:0.5625"');
    expect(out).toContain('style="--ar:1.3333"');
    expect(out).toMatch(/<\/div><figcaption>Lễ<\/figcaption><\/figure>$/);
  });

  it('xem trước trình soạn: kích thước đo trong trình duyệt chỉ dùng cho ảnh chưa có width/height', () => {
    const measured = new Map([['/a.png', { width: 900, height: 1600 }]]);
    expect(renderRichHtml(fig('img-auto'), measured)).toContain('show-side');
    expect(renderRichHtml(fig('img-auto', ' width="1600" height="900"'), measured)).toContain('show-full');
  });
});
