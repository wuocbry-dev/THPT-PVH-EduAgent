// Màu nhận diện của trường (bước 54) – MỘT nguồn cho ảnh mạng xã hội vẽ ở máy chủ. Giá trị phải đúng bằng token cùng tên trong
// `:root` của apps/web/src/app/globals.css (unit test `brand.spec.ts` so từng màu: đổi màu web mà quên ở đây thì test đỏ).
export const BRAND_COLORS = {
  background: '#f5f8fb',
  surface: '#ffffff',
  foreground: '#0e1c2f',
  muted: '#4b5d73',
  primary: '#0369a1',
  primarySoft: '#e3f1fa',
  accent: '#0284c7',
  navy: '#0c3b5e',
  heroFrom: '#075985',
  heroTo: '#0c3b5e',
  paperLine: 'rgb(3 105 161 / 0.05)',
  paperLineStrong: 'rgb(3 105 161 / 0.1)',
  paperMargin: 'rgb(190 18 60 / 0.16)',
} as const;
export type BrandColor = keyof typeof BRAND_COLORS;

// Tên biến CSS tương ứng trong globals.css.
export const BRAND_CSS_VARS: Record<BrandColor, string> = {
  background: '--background',
  surface: '--surface',
  foreground: '--foreground',
  muted: '--muted',
  primary: '--primary',
  primarySoft: '--primary-soft',
  accent: '--accent',
  navy: '--navy',
  heroFrom: '--hero-from',
  heroTo: '--hero-to',
  paperLine: '--paper-line',
  paperLineStrong: '--paper-line-strong',
  paperMargin: '--paper-margin',
};

// "rgb(3 105 161 / 0.05)" → "rgba(3, 105, 161, 0.05)" (cú pháp canvas chắc chắn hiểu); mã hex giữ nguyên. `alpha` ghi đè độ mờ.
export function canvasColor(value: string, alpha?: number): string {
  const m = /^rgb\(\s*(\d+)\s+(\d+)\s+(\d+)\s*(?:\/\s*([\d.]+))?\s*\)$/.exec(value);
  if (m) return `rgba(${m[1]}, ${m[2]}, ${m[3]}, ${alpha ?? m[4] ?? 1})`;
  const h = /^#([0-9a-f]{6})$/i.exec(value);
  if (h && alpha !== undefined) {
    const n = parseInt(h[1]!, 16);
    return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
  }
  return value;
}
