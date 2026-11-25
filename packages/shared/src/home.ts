// Bước 49 – trang chủ công khai: banner ảnh/video và các khối bật/tắt được. Chỉ hằng số và hàm thuần trả GIÁ TRỊ;
// đổi giá trị → lớp Tailwind nằm ở apps/web (features/site/lib/hero-style.ts) để Tailwind quét được.

// Khối trang chủ, thứ tự cố định (không kéo thả).
export const HOME_SECTIONS = ['stats', 'news', 'learning', 'moments', 'videos', 'notices', 'admission'] as const;
export type HomeSection = (typeof HOME_SECTIONS)[number];

export const HOME_SECTION_INFO: Record<HomeSection, { label: string; description: string }> = {
  stats: { label: 'Số liệu', description: 'Số học sinh, lớp, tài liệu số, sự kiện sắp tới (chỉ tổng số).' },
  news: { label: 'Tin nổi bật', description: 'Một tin ảnh lớn và vài tin nhỏ kiểu tạp chí.' },
  learning: { label: 'Góc học tập trực tuyến', description: 'Thư viện số, trắc nghiệm, hỏi bài, sách nói và sách mới.' },
  moments: { label: 'Khoảnh khắc ở trường', description: 'Ảnh trong các bài đã đăng, bấm xem lớn.' },
  videos: { label: 'Video hoạt động', description: 'Video trong bài đã đăng và video YouTube nhúng trong bài.' },
  notices: { label: 'Thông báo và sự kiện', description: 'Thông báo mới và sự kiện sắp tới, hai cột.' },
  admission: { label: 'Tuyển sinh', description: 'Dải dẫn tới trang tuyển sinh cuối trang.' },
};

// Giá trị lưu khi quản trị tắt hết các khối (chuỗi rỗng = mặc định = bật tất cả).
export const HOME_SECTIONS_NONE = 'none';

export const HERO_KINDS = ['image', 'video'] as const;
export const HERO_LAYOUTS = ['full', 'contained'] as const;
export const HERO_HEIGHTS = ['low', 'medium', 'high'] as const;
export const HERO_OVERLAYS = ['none', 'light', 'medium', 'strong'] as const;
export type HeroKind = (typeof HERO_KINDS)[number];
export type HeroLayout = (typeof HERO_LAYOUTS)[number];
export type HeroHeight = (typeof HERO_HEIGHTS)[number];
export type HeroOverlay = (typeof HERO_OVERLAYS)[number];

// Video banner: chỉ video READY trong bài đã đăng, tối đa 20 MB (tự phát nên phải nhẹ).
export const HERO_VIDEO_MAX_BYTES = 20 * 1024 * 1024;
export const HERO_VIDEO_TOO_BIG =
  'Video quá nặng cho banner (tối đa 20 MB), hãy nén lại 720p hoặc 1080p, 10–30 giây, không tiếng';
export const HERO_BADGE_MAX = 40;
export const HERO_TAGLINE_MAX = 200;
export const HERO_DEFAULT_BADGE = 'Năm học 2026–2027';
export const HERO_DEFAULT_TAGLINE =
  'Năm đặt nền móng: ổn định chuyên môn, xây dựng nền nếp và văn hóa trường học, từng bước phát triển giáo dục STEM, môi trường tiếng Anh và tiếp cận công nghệ.';

// Chữ trên banner là văn bản thường: không ký tự điều khiển, không < >.
// eslint-disable-next-line no-control-regex
export const HERO_TEXT_BAD = /[\u0000-\u001f\u007f<>]/;

export interface HeroFocus {
  x: number;
  y: number;
}

const FOCUS_RE = /^(\d{1,3}),(\d{1,3})$/;

// "x,y" (phần trăm 0–100) → điểm lấy nét; sai dạng hoặc ngoài khoảng → null.
export function readHeroFocus(value: string | null | undefined): HeroFocus | null {
  const m = FOCUS_RE.exec((value ?? '').trim());
  if (!m) return null;
  const x = Number(m[1]);
  const y = Number(m[2]);
  return x <= 100 && y <= 100 ? { x, y } : null;
}

// Như readHeroFocus nhưng luôn có giá trị (sai → giữa ảnh).
export function parseHeroFocus(value: string | null | undefined): HeroFocus {
  return readHeroFocus(value) ?? { x: 50, y: 50 };
}

export const formatHeroFocus = (f: HeroFocus) => `${Math.round(f.x)},${Math.round(f.y)}`;

// Phóng to ảnh/video banner khi quản trị tự căn chỉnh (phần trăm; 100 = vừa phủ kín khung).
export const HERO_ZOOM_MIN = 100;
export const HERO_ZOOM_MAX = 300;

export function clampHeroZoom(value: string | number | null | undefined): number {
  const n = Math.round(Number(value ?? HERO_ZOOM_MIN));
  return Number.isFinite(n) ? Math.min(HERO_ZOOM_MAX, Math.max(HERO_ZOOM_MIN, n)) : HERO_ZOOM_MIN;
}

interface Size {
  width: number;
  height: number;
}

// Kéo ảnh `delta` px trong khung → điểm lấy nét mới. Ảnh phủ kín khung (object-cover) rồi phóng to quanh điểm lấy nét, nên mép
// trái của ảnh = x% × (bề ngang khung − bề ngang ảnh đã phóng); chiều nào ảnh vừa khít khung thì không dời được.
export function panHeroFocus(from: HeroFocus, delta: { x: number; y: number }, frame: Size, media: Size, zoom: number): HeroFocus {
  const scale = Math.max(frame.width / media.width, frame.height / media.height) * (zoom / 100);
  const axis = (start: number, move: number, frameSize: number, mediaSize: number) => {
    const spare = mediaSize * scale - frameSize;
    return spare < 1 ? start : Math.min(100, Math.max(0, start - (move / spare) * 100));
  };
  return {
    x: axis(from.x, delta.x, frame.width, media.width),
    y: axis(from.y, delta.y, frame.height, media.height),
  };
}

// Danh sách khối đang bật: bỏ giá trị lạ, giữ thứ tự cố định; trống/chưa cấu hình = tất cả, 'none' = không khối nào.
export function parseHomeSections(value: string | null | undefined): HomeSection[] {
  const raw = (value ?? '').trim();
  if (raw === '') return [...HOME_SECTIONS];
  if (raw === HOME_SECTIONS_NONE) return [];
  const chosen = new Set(raw.split(',').map((s) => s.trim()));
  return HOME_SECTIONS.filter((s) => chosen.has(s));
}

// Giá trị lưu từ danh sách khối đang chọn (tất cả → '' = mặc định; không khối nào → 'none').
export function formatHomeSections(sections: readonly string[]): string {
  const chosen = HOME_SECTIONS.filter((s) => sections.includes(s));
  if (chosen.length === HOME_SECTIONS.length) return '';
  return chosen.length === 0 ? HOME_SECTIONS_NONE : chosen.join(',');
}

// Video banner chỉ tự phát trên màn hình lớn, không bật giảm chuyển động, không bật tiết kiệm dữ liệu.
export function shouldAutoplay(env: { wide: boolean; reducedMotion: boolean; saveData: boolean; userPaused?: boolean }): boolean {
  return env.wide && !env.reducedMotion && !env.saveData && !env.userPaused;
}

const pick = <T extends string>(list: readonly T[], value: string | undefined, fallback: T): T =>
  (list as readonly string[]).includes(value ?? '') ? (value as T) : fallback;

export interface HeroConfig {
  kind: HeroKind;
  layout: HeroLayout;
  height: HeroHeight;
  overlay: HeroOverlay;
  focus: HeroFocus;
  zoom: number;
  badge: string;
  tagline: string;
}

// Cấu hình banner từ các khoá site.hero_* (đã lưu hoặc đang gõ); giá trị sai → mặc định.
export function heroConfigOf(values: Partial<Record<string, string | undefined>>): HeroConfig {
  const text = (v: string | undefined, fallback: string, max: number) => {
    const t = (v ?? '').trim();
    return t && !HERO_TEXT_BAD.test(t) ? t.slice(0, max) : fallback;
  };
  return {
    kind: pick(HERO_KINDS, values['site.hero_kind'], 'image'),
    layout: pick(HERO_LAYOUTS, values['site.hero_layout'], 'full'),
    height: pick(HERO_HEIGHTS, values['site.hero_height'], 'medium'),
    overlay: pick(HERO_OVERLAYS, values['site.hero_overlay'], 'none'),
    focus: parseHeroFocus(values['site.hero_focus']),
    zoom: clampHeroZoom(values['site.hero_zoom']),
    badge: text(values['site.hero_badge'], HERO_DEFAULT_BADGE, HERO_BADGE_MAX),
    tagline: text(values['site.hero_tagline'], HERO_DEFAULT_TAGLINE, HERO_TAGLINE_MAX),
  };
}

// GET /api/public/stats – chỉ tổng số (không danh sách, không dữ liệu cá nhân).
export interface PublicStatsDto {
  students: number; // học sinh đang học năm hiện hành
  classes: number; // lớp năm hiện hành
  libraryItems: number; // tài liệu thư viện số khách xem được
  upcomingEvents: number; // sự kiện toàn trường sắp tới
}

// GET /api/public/videos – video trong kho (bài đã đăng) và video YouTube nhúng trong bài đã đăng.
export type PublicVideoDto =
  | { kind: 'FILE'; url: string; postSlug: string; postTitle: string }
  | { kind: 'YOUTUBE'; youtubeId: string; postSlug: string; postTitle: string };
export const PUBLIC_VIDEOS_LIMIT = 8;
