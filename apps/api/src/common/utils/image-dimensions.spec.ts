import { readImageSize } from './image-dimensions.js';

// Bước 50 – đọc kích thước từ phần đầu tệp, không giải mã ảnh.
const u16be = (n: number) => Buffer.from([(n >> 8) & 0xff, n & 0xff]);
const u16le = (n: number) => Buffer.from([n & 0xff, (n >> 8) & 0xff]);
const u32be = (n: number) => {
  const b = Buffer.alloc(4);
  b.writeUInt32BE(n);
  return b;
};

function png(width: number, height: number): Buffer {
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), u32be(13), Buffer.from('IHDR'), u32be(width), u32be(height), Buffer.alloc(9)]);
}

function gif(width: number, height: number): Buffer {
  return Buffer.concat([Buffer.from('GIF89a'), u16le(width), u16le(height), Buffer.alloc(8)]);
}

function riff(chunk: string, payload: Buffer): Buffer {
  return Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBP'), Buffer.from(chunk), Buffer.alloc(4), payload]);
}
const webpLossy = (w: number, h: number) => riff('VP8 ', Buffer.concat([Buffer.alloc(3), Buffer.from([0x9d, 0x01, 0x2a]), u16le(w), u16le(h), Buffer.alloc(4)]));
const webpLossless = (w: number, h: number) => {
  const bits = Buffer.alloc(4);
  bits.writeUInt32LE(((w - 1) & 0x3fff) | (((h - 1) & 0x3fff) << 14));
  return riff('VP8L', Buffer.concat([Buffer.from([0x2f]), bits, Buffer.alloc(4)]));
};
const webpExtended = (w: number, h: number) => {
  const size = Buffer.alloc(6);
  size.writeUIntLE(w - 1, 0, 3);
  size.writeUIntLE(h - 1, 3, 3);
  return riff('VP8X', Buffer.concat([Buffer.alloc(4), size, Buffer.alloc(4)]));
};

// APP1 EXIF với một mục Orientation (TIFF big-endian).
function exif(orientation: number): Buffer {
  const tiff = Buffer.concat([Buffer.from('MM'), u16be(42), u32be(8), u16be(1), u16be(0x0112), u16be(3), u32be(1), u16be(orientation), u16be(0), u32be(0)]);
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  return Buffer.concat([Buffer.from([0xff, 0xe1]), u16be(body.length + 2), body]);
}

function jpeg(width: number, height: number, orientation?: number): Buffer {
  const app0 = Buffer.concat([Buffer.from([0xff, 0xe0]), u16be(16), Buffer.from('JFIF\0', 'latin1'), Buffer.alloc(9)]);
  const dqt = Buffer.concat([Buffer.from([0xff, 0xdb]), u16be(67), Buffer.alloc(65)]);
  const sof = Buffer.concat([Buffer.from([0xff, 0xc0]), u16be(17), Buffer.from([8]), u16be(height), u16be(width), Buffer.alloc(10)]);
  const sos = Buffer.from([0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, ...(orientation ? [exif(orientation)] : []), dqt, sof, sos, Buffer.alloc(32)]);
}

describe('readImageSize', () => {
  it('PNG, GIF', () => {
    expect(readImageSize(png(1920, 1080))).toEqual({ width: 1920, height: 1080 });
    expect(readImageSize(gif(320, 480))).toEqual({ width: 320, height: 480 });
  });

  it('WebP: VP8, VP8L, VP8X', () => {
    expect(readImageSize(webpLossy(800, 600))).toEqual({ width: 800, height: 600 });
    expect(readImageSize(webpLossless(1000, 2000))).toEqual({ width: 1000, height: 2000 });
    expect(readImageSize(webpExtended(4032, 3024))).toEqual({ width: 4032, height: 3024 });
  });

  it('JPEG: quét marker tới SOF; EXIF Orientation 5–8 đổi chỗ rộng/cao', () => {
    expect(readImageSize(jpeg(4000, 3000))).toEqual({ width: 4000, height: 3000 });
    expect(readImageSize(jpeg(4000, 3000, 1))).toEqual({ width: 4000, height: 3000 });
    expect(readImageSize(jpeg(4000, 3000, 6))).toEqual({ width: 3000, height: 4000 });
    expect(readImageSize(jpeg(4000, 3000, 8))).toEqual({ width: 3000, height: 4000 });
    expect(readImageSize(jpeg(4000, 3000, 3))).toEqual({ width: 4000, height: 3000 });
  });

  it('tệp cụt, rác, kích thước 0 → null (không ném lỗi)', () => {
    expect(readImageSize(jpeg(4000, 3000, 6).subarray(0, 60))).toBeNull();
    expect(readImageSize(png(10, 10).subarray(0, 20))).toBeNull();
    expect(readImageSize(webpLossy(10, 10).subarray(0, 24))).toBeNull();
    expect(readImageSize(Buffer.from('không phải ảnh'))).toBeNull();
    expect(readImageSize(Buffer.alloc(0))).toBeNull();
    expect(readImageSize(png(0, 100))).toBeNull();
    expect(readImageSize(Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0x00]), Buffer.alloc(50, 0x11)]))).toBeNull();
  });
});
