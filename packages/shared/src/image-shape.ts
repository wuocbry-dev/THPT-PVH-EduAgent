// Bước 50 – ảnh tự căn theo khung. Hàm thuần dùng chung cho API (mô tả ảnh cho agent) và web (bố cục ảnh trong bài,
// ảnh thu nhỏ, lưới "Khoảnh khắc ở trường"). Kích thước đọc từ tệp lúc tải lên (`media.width/height`).

// landscape: rộng ≥ 1,2 × cao; tall: cao ≥ 1,5 × rộng; portrait: cao ≥ 1,2 × rộng; còn lại square.
// Thiếu kích thước → unknown (giao diện xử lý như ảnh ngang, không đoán).
export type ImageShape = 'landscape' | 'square' | 'portrait' | 'tall' | 'unknown';

export const IMAGE_SHAPE_NAMES: Record<ImageShape, string> = {
  landscape: 'ảnh ngang',
  square: 'ảnh vuông',
  portrait: 'ảnh dọc',
  tall: 'ảnh rất dọc',
  unknown: 'ảnh',
};

const validSize = (n: number | null | undefined): n is number => typeof n === 'number' && Number.isFinite(n) && n > 0;

export function imageShape(width: number | null | undefined, height: number | null | undefined): ImageShape {
  if (!validSize(width) || !validSize(height)) return 'unknown';
  if (width >= 1.2 * height) return 'landscape';
  if (height >= 1.5 * width) return 'tall';
  if (height >= 1.2 * width) return 'portrait';
  return 'square';
}

export const isUprightShape = (shape: ImageShape): boolean => shape === 'portrait' || shape === 'tall';

// Tỉ lệ rộng/cao, null khi thiếu kích thước.
export function imageRatio(width: number | null | undefined, height: number | null | undefined): number | null {
  return validSize(width) && validSize(height) ? width / height : null;
}

// Ảnh trong khung cố định: tỉ lệ gần khung → `cover` (cắt lấp đầy như cũ); lệch nhiều (ảnh dọc trong khung ngang, ảnh
// toàn cảnh trong khung dọc) → `contain` (hiện trọn ảnh, hai bên là nền mờ của chính ảnh). Thiếu kích thước → cover.
export type FitMode = 'cover' | 'contain';
export const FIT_NARROW_LIMIT = 0.75;
export const FIT_WIDE_LIMIT = 1.8;

export function fitMode(ratio: number | null | undefined, frameRatio: number): FitMode {
  if (!validSize(ratio) || !validSize(frameRatio)) return 'cover';
  const relative = ratio / frameRatio;
  return relative < FIT_NARROW_LIMIT || relative > FIT_WIDE_LIMIT ? 'contain' : 'cover';
}

// Lưới "Khoảnh khắc ở trường": 4 cột × 2 hàng (điện thoại 2 cột), khuôn theo SỐ ảnh để luôn lấp kín, không ô trống.
//   full = 4×2 (điện thoại 2×2), big = 2×2, wide = 2×1, small = 1×1.
export type MosaicTile = 'full' | 'big' | 'wide' | 'small';
export const MOSAIC_MAX = 5;
export const MOSAIC_COLUMNS = 4;
export const MOSAIC_ROWS = 2;

export const MOSAIC_TILE_AREA: Record<MosaicTile, number> = { full: 8, big: 4, wide: 2, small: 1 };

export function mosaicTemplate(count: number): MosaicTile[] {
  const n = Math.min(Math.max(Math.floor(count), 0), MOSAIC_MAX);
  switch (n) {
    case 0:
      return [];
    case 1:
      return ['full'];
    case 2:
      return ['big', 'big'];
    case 3:
      return ['big', 'wide', 'wide'];
    case 4:
      return ['big', 'small', 'small', 'wide'];
    default:
      return ['big', 'small', 'small', 'small', 'small'];
  }
}

// Ghép ảnh vào khuôn: ảnh dọc ưu tiên vào ô lớn (full/big), ảnh còn lại giữ thứ tự (mới nhất trước).
export function arrangeMosaic<T>(items: readonly T[], shapeOf: (item: T) => ImageShape): { item: T; tile: MosaicTile }[] {
  const picked = items.slice(0, MOSAIC_MAX);
  const tiles = mosaicTemplate(picked.length);
  const bigSlots = tiles.filter((t) => t === 'full' || t === 'big').length;
  const upright = picked.filter((i) => isUprightShape(shapeOf(i))).slice(0, bigSlots);
  const ordered = [...upright, ...picked.filter((i) => !upright.includes(i))];
  // Ô lớn đứng đầu khuôn; ô lớn chưa có ảnh dọc thì lấy ảnh kế tiếp theo thứ tự.
  return tiles.map((tile, index) => ({ item: ordered[index]!, tile }));
}
