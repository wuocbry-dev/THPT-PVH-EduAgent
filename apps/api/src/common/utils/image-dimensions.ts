// Bước 50 – đọc kích thước ảnh từ phần đầu tệp (không giải mã ảnh, không thư viện): PNG (IHDR), GIF (màn hình logic),
// WebP (VP8 / VP8L / VP8X), JPEG (quét marker tới SOF). JPEG có EXIF Orientation 5–8 thì đổi chỗ rộng/cao vì trình duyệt
// tự xoay ảnh theo EXIF. Tệp hỏng, cụt hoặc không phải ảnh → null (không từ chối tải lên: nhận dạng loại do detectMediaType).

export interface ImageSize {
  width: number;
  height: number;
}

// Đủ cho JPEG có EXIF/ảnh thu nhỏ nhúng lớn; thiếu thì người gọi đọc cả tệp (≤ IMAGE_SIZE_FULL_READ_MAX).
export const IMAGE_SIZE_HEAD_BYTES = 256 * 1024;
export const IMAGE_SIZE_FULL_READ_MAX = 10 * 1024 * 1024;
const MAX_SIDE = 100_000;

const ok = (width: number, height: number): ImageSize | null =>
  Number.isInteger(width) && Number.isInteger(height) && width > 0 && height > 0 && width <= MAX_SIDE && height <= MAX_SIDE
    ? { width, height }
    : null;

const ascii = (b: Buffer, at: number, text: string) => b.length >= at + text.length && b.toString('latin1', at, at + text.length) === text;

export function readImageSize(bytes: Buffer): ImageSize | null {
  try {
    if (ascii(bytes, 0, '\x89PNG\r\n\x1a\n')) return png(bytes);
    if (ascii(bytes, 0, 'GIF87a') || ascii(bytes, 0, 'GIF89a')) return gif(bytes);
    if (ascii(bytes, 0, 'RIFF') && ascii(bytes, 8, 'WEBP')) return webp(bytes);
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return jpeg(bytes);
  } catch {
    // Đọc lệch biên (tệp cụt) → coi như không đọc được.
  }
  return null;
}

// JPEG là loại duy nhất có thể cần nhiều hơn phần đầu tệp (SOF nằm sau EXIF/ảnh thu nhỏ nhúng).
export const isJpeg = (bytes: Buffer) => bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;

function png(b: Buffer): ImageSize | null {
  if (!ascii(b, 12, 'IHDR') || b.length < 24) return null;
  return ok(b.readUInt32BE(16), b.readUInt32BE(20));
}

function gif(b: Buffer): ImageSize | null {
  if (b.length < 10) return null;
  return ok(b.readUInt16LE(6), b.readUInt16LE(8));
}

function webp(b: Buffer): ImageSize | null {
  if (ascii(b, 12, 'VP8 ')) {
    // Khung chính: 3 byte thẻ khung + mã bắt đầu 9d 01 2a, rồi rộng/cao 14 bit.
    if (b.length < 30 || b[23] !== 0x9d || b[24] !== 0x01 || b[25] !== 0x2a) return null;
    return ok(b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff);
  }
  if (ascii(b, 12, 'VP8L')) {
    if (b.length < 25 || b[20] !== 0x2f) return null;
    const bits = b.readUInt32LE(21);
    return ok((bits & 0x3fff) + 1, ((bits >>> 14) & 0x3fff) + 1);
  }
  if (ascii(b, 12, 'VP8X')) {
    if (b.length < 30) return null;
    return ok(b.readUIntLE(24, 3) + 1, b.readUIntLE(27, 3) + 1);
  }
  return null;
}

// SOF0–SOF15 trừ DHT (C4), JPG (C8), DAC (CC).
const isSof = (m: number) => m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc;

function jpeg(b: Buffer): ImageSize | null {
  let orientation = 1;
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return null;
    let marker = b[i + 1]!;
    // Byte đệm 0xFF trước marker.
    while (marker === 0xff && i + 2 < b.length) {
      i++;
      marker = b[i + 1]!;
    }
    if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
      i += 2;
      continue;
    }
    // Hết ảnh hoặc bắt đầu dữ liệu nén mà chưa gặp SOF.
    if (marker === 0xd9 || marker === 0xda) return null;
    const length = b.readUInt16BE(i + 2);
    if (length < 2) return null;
    const start = i + 4;
    if (marker === 0xe1 && orientation === 1) orientation = exifOrientation(b, start, start + length - 2);
    if (isSof(marker)) {
      if (start + 5 > b.length) return null;
      const height = b.readUInt16BE(start + 1);
      const width = b.readUInt16BE(start + 3);
      return orientation >= 5 && orientation <= 8 ? ok(height, width) : ok(width, height);
    }
    i = start + length - 2;
  }
  return null;
}

// Orientation (thẻ 0x0112) trong IFD0 của khối APP1 "Exif\0\0". Lỗi/thiếu → 1 (không xoay).
function exifOrientation(b: Buffer, start: number, end: number): number {
  if (end > b.length || !ascii(b, start, 'Exif\0\0')) return 1;
  const tiff = start + 6;
  const little = ascii(b, tiff, 'II');
  if (!little && !ascii(b, tiff, 'MM')) return 1;
  const u16 = (at: number) => (little ? b.readUInt16LE(at) : b.readUInt16BE(at));
  const u32 = (at: number) => (little ? b.readUInt32LE(at) : b.readUInt32BE(at));
  if (u16(tiff + 2) !== 42) return 1;
  const ifd = tiff + u32(tiff + 4);
  if (ifd + 2 > end) return 1;
  const count = u16(ifd);
  for (let k = 0; k < count; k++) {
    const entry = ifd + 2 + k * 12;
    if (entry + 12 > end) return 1;
    if (u16(entry) === 0x0112) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : 1;
    }
  }
  return 1;
}
