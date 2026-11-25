// Bước 49 – hàm thuần của banner và khối trang chủ (@pvh/shared) và đổi cấu hình → lớp Tailwind (apps/web, shared/lib/hero-style).
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  formatHomeSections,
  HERO_DEFAULT_BADGE,
  HERO_DEFAULT_TAGLINE,
  clampHeroZoom,
  heroConfigOf,
  HOME_SECTIONS,
  panHeroFocus,
  parseHeroFocus,
  parseHomeSections,
  readHeroFocus,
  shouldAutoplay,
  type HeroConfig,
} from '@pvh/shared';

// hero-style.ts nằm ở apps/web (để Tailwind quét được lớp): nạp động theo đường dẫn vì tsc của api không nhận tệp ngoài rootDir.
type HeroStyleFn = (
  config: Pick<HeroConfig, 'layout' | 'height' | 'overlay' | 'focus' | 'zoom'>,
  mode?: 'responsive' | 'desktop' | 'mobile',
) => { frame: string; height: string; overlayBase: string; overlayGradient: string; inner: string; media: { objectPosition: string; transform?: string; transformOrigin?: string } };
let heroStyle: HeroStyleFn;
beforeAll(async () => {
  const file = resolve(import.meta.dirname, '../../web/src/shared/lib/hero-style.ts');
  ({ heroStyle } = (await import(pathToFileURL(file).href)) as { heroStyle: HeroStyleFn });
});

describe('điểm lấy nét (site.hero_focus)', () => {
  it('đọc "x,y" phần trăm 0–100, sai dạng/ngoài khoảng → null (parse thì về giữa ảnh)', () => {
    expect(readHeroFocus('30,70')).toEqual({ x: 30, y: 70 });
    expect(readHeroFocus(' 0,100 ')).toEqual({ x: 0, y: 100 });
    for (const bad of ['101,5', '5,101', '-1,5', '5', 'a,b', '5,5,5', '1000,1', '', null, undefined]) {
      expect(readHeroFocus(bad)).toBeNull();
    }
    expect(parseHeroFocus('x')).toEqual({ x: 50, y: 50 });
  });
});

describe('tự căn chỉnh banner', () => {
  it('độ phóng luôn trong 100–300, sai → 100', () => {
    expect([clampHeroZoom('150'), clampHeroZoom('50'), clampHeroZoom('999'), clampHeroZoom('abc'), clampHeroZoom(undefined)]).toEqual([150, 100, 300, 100, 100]);
  });

  it('kéo ảnh sang phải thì lộ phần bên trái; chiều vừa khít khung không dời được; phóng to thì dời được cả hai chiều', () => {
    const frame = { width: 800, height: 300 };
    const media = { width: 1600, height: 900 }; // phủ kín: 800 × 450, dư 150 px chiều dọc
    const center = { x: 50, y: 50 };
    expect(panHeroFocus(center, { x: 100, y: 75 }, frame, media, 100)).toEqual({ x: 50, y: 0 });
    expect(panHeroFocus(center, { x: 0, y: -30 }, frame, media, 100)).toEqual({ x: 50, y: 70 });
    // Phóng 200%: 1600 × 900, dư 800 px ngang.
    expect(panHeroFocus(center, { x: 80, y: 0 }, frame, media, 200)).toEqual({ x: 40, y: 50 });
    expect(panHeroFocus(center, { x: -9999, y: 0 }, frame, media, 200).x).toBe(100);
  });
});

describe('khối trang chủ (site.home_sections)', () => {
  it('trống = tất cả; bỏ giá trị lạ; giữ thứ tự cố định; "none" = không khối nào', () => {
    expect(parseHomeSections('')).toEqual([...HOME_SECTIONS]);
    expect(parseHomeSections(undefined)).toEqual([...HOME_SECTIONS]);
    expect(parseHomeSections('videos,stats,la,stats')).toEqual(['stats', 'videos']);
    expect(parseHomeSections('none')).toEqual([]);
  });

  it('lưu: chọn tất cả → "" (mặc định), không chọn gì → "none", còn lại theo thứ tự cố định', () => {
    expect(formatHomeSections([...HOME_SECTIONS])).toBe('');
    expect(formatHomeSections([])).toBe('none');
    expect(formatHomeSections(['admission', 'news'])).toBe('news,admission');
    expect(parseHomeSections(formatHomeSections(['moments']))).toEqual(['moments']);
  });
});

describe('cấu hình banner', () => {
  it('giá trị sai hoặc trống → mặc định; chữ có < > bị bỏ qua', () => {
    const c = heroConfigOf({ 'site.hero_kind': 'gif', 'site.hero_height': 'high', 'site.hero_badge': '<b>x</b>', 'site.hero_tagline': '' });
    expect(c).toMatchObject({ kind: 'image', layout: 'full', height: 'high', overlay: 'none', focus: { x: 50, y: 50 } });
    expect(c.badge).toBe(HERO_DEFAULT_BADGE);
    expect(c.tagline).toBe(HERO_DEFAULT_TAGLINE);
    expect(heroConfigOf({ 'site.hero_badge': 'Khai giảng 05/9' }).badge).toBe('Khai giảng 05/9');
  });

  it('đổi thành lớp: tràn màn hình sát header, bằng bố cục bo góc và thấp hơn một bậc, object-position theo điểm lấy nét', () => {
    const full = heroStyle(heroConfigOf({ 'site.hero_layout': 'full', 'site.hero_height': 'medium', 'site.hero_focus': '20,80' }));
    expect(full.frame).toContain('full-bleed');
    expect(full.frame).toContain('-mt-8');
    expect(full.height).toContain('md:min-h-[75svh]');
    expect(full.media).toEqual({ objectPosition: '20% 80%' });
    const zoomed = heroStyle(heroConfigOf({ 'site.hero_focus': '20,80', 'site.hero_zoom': '150' }));
    expect(zoomed.media).toEqual({ objectPosition: '20% 80%', transform: 'scale(1.5)', transformOrigin: '20% 80%' });
    expect(full.inner).toContain('max-w-7xl');

    const contained = heroStyle(heroConfigOf({ 'site.hero_layout': 'contained', 'site.hero_height': 'medium' }));
    expect(contained.frame).toContain('rounded-2xl');
    expect(contained.frame).not.toContain('full-bleed');
    expect(contained.height).toContain('md:min-h-[60svh]');
  });

  it('lớp phủ đậm dần theo mức; xem trước dựng đúng kiểu máy tính/điện thoại (không phụ thuộc màn hình người sửa)', () => {
    const at = (overlay: string, mode?: 'desktop' | 'mobile') => heroStyle(heroConfigOf({ 'site.hero_overlay': overlay }), mode);
    expect(at('none')).toMatchObject({ overlayBase: '', overlayGradient: '' });
    expect(at('light').overlayBase).toBe('bg-hero-to/20');
    expect(at('strong').overlayBase).toBe('bg-hero-to/45');
    expect(at('light').overlayGradient).toContain('lg:bg-linear-to-r');
    expect(at('light', 'desktop').overlayGradient).not.toContain('lg:');
    expect(at('light', 'mobile').overlayGradient).toContain('bg-linear-to-t');
  });
});

describe('tự phát video banner', () => {
  const base = { wide: true, reducedMotion: false, saveData: false };
  it('chỉ khi màn hình lớn, không giảm chuyển động, không tiết kiệm dữ liệu, người xem chưa bấm tạm dừng', () => {
    expect(shouldAutoplay(base)).toBe(true);
    expect(shouldAutoplay({ ...base, wide: false })).toBe(false);
    expect(shouldAutoplay({ ...base, reducedMotion: true })).toBe(false);
    expect(shouldAutoplay({ ...base, saveData: true })).toBe(false);
    expect(shouldAutoplay({ ...base, userPaused: true })).toBe(false);
  });
});

// Số đo tương phản (WCAG 2.x) của chữ trắng trên lớp phủ mức "nhạt" phủ lên ảnh trắng tuyệt đối (trường hợp xấu nhất).
describe('tương phản chữ trên banner', () => {
  const lin = (c: number) => {
    const v = c / 255;
    return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  const lum = ([r, g, b]: number[]) => 0.2126 * lin(r!) + 0.7152 * lin(g!) + 0.0722 * lin(b!);
  const over = (fg: number[], a: number) => fg.map((c) => c * a + 255 * (1 - a));
  const ratio = (a: number[], b: number[]) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi! + 0.05) / (lo! + 0.05);
  };
  // Mức nhạt: lớp đều 0,20 + đỉnh lớp chuyển màu ở vùng chữ 0,65 → độ phủ hiệu dụng 1 − 0,8 × 0,35 = 0,72.
  const alpha = 1 - (1 - 0.2) * (1 - 0.65);

  it('chế độ sáng (hero-to #0c3b5e, chữ #ffffff) và tối (#0a1321, chữ #f0f8ff) đều ≥ 4,5:1', () => {
    expect(alpha).toBeCloseTo(0.72, 5);
    expect(ratio([255, 255, 255], over([0x0c, 0x3b, 0x5e], alpha))).toBeGreaterThanOrEqual(4.5);
    expect(ratio([0xf0, 0xf8, 0xff], over([0x0a, 0x13, 0x21], alpha))).toBeGreaterThanOrEqual(4.5);
  });
});
