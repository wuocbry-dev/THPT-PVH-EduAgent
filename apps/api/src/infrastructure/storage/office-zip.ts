import { inflateRawSync } from 'node:zlib';

// Bước 30 – nhận dạng tệp Office Open XML (DOCX/XLSX/PPTX) theo nội dung, không tin đuôi file hay Content-Type.
// Tệp Office là ZIP có `[Content_Types].xml` khai báo phần chính. Chỉ đọc mục lục ZIP và đúng một mục đó (giới hạn
// dung lượng giải nén để chống ZIP bomb); không giải nén phần nào khác. Từ chối tệp có macro (VBA), mẫu (.dotx…)
// và ZIP thường.

export type OfficeKind = 'docx' | 'xlsx' | 'pptx';

const MAIN_TYPES: Record<OfficeKind, string> = {
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml',
};

const EOCD_SIG = 0x06054b50;
const CDH_SIG = 0x02014b50;
const LFH_SIG = 0x04034b50;
const MAX_CONTENT_TYPES_BYTES = 256 * 1024;
const MAX_ENTRIES = 20_000;

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  localOffset: number;
}

export const isZip = (b: Buffer): boolean => b.length >= 4 && b.readUInt32LE(0) === LFH_SIG;

// Đọc mục lục (central directory) của ZIP; null nếu không đúng cấu trúc.
function readEntries(buf: Buffer): ZipEntry[] | null {
  // End of central directory nằm trong 64 KB + 22 byte cuối.
  const from = Math.max(0, buf.length - 0xffff - 22);
  let eocd = -1;
  for (let i = buf.length - 22; i >= from; i--) {
    if (buf.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const count = buf.readUInt16LE(eocd + 10);
  const cdOffset = buf.readUInt32LE(eocd + 16);
  if (count === 0 || count > MAX_ENTRIES || cdOffset >= buf.length) return null;

  const entries: ZipEntry[] = [];
  let p = cdOffset;
  for (let i = 0; i < count; i++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== CDH_SIG) return null;
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    if (p + 46 + nameLen > buf.length) return null;
    entries.push({
      method: buf.readUInt16LE(p + 10),
      compressedSize: buf.readUInt32LE(p + 20),
      size: buf.readUInt32LE(p + 24),
      localOffset: buf.readUInt32LE(p + 42),
      name: buf.subarray(p + 46, p + 46 + nameLen).toString('utf8'),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return entries;
}

function readEntry(buf: Buffer, entry: ZipEntry, maxBytes = MAX_CONTENT_TYPES_BYTES): Buffer | null {
  const p = entry.localOffset;
  if (p + 30 > buf.length || buf.readUInt32LE(p) !== LFH_SIG) return null;
  const start = p + 30 + buf.readUInt16LE(p + 26) + buf.readUInt16LE(p + 28);
  const end = start + entry.compressedSize;
  if (end > buf.length || entry.size > maxBytes) return null;
  const data = buf.subarray(start, end);
  try {
    if (entry.method === 0) return data;
    // Giới hạn dung lượng giải nén theo số thực tế (không tin kích thước ghi trong mục lục): chống ZIP bomb.
    if (entry.method === 8) return inflateRawSync(data, { maxOutputLength: maxBytes });
  } catch {
    return null;
  }
  return null;
}

// Bước 39: đọc đúng một phần (vd. word/document.xml) của tệp Office đã nhận dạng, giới hạn dung lượng giải nén.
// `too_large` khi phần đó vượt `maxBytes`, `missing` khi không có hoặc ZIP hỏng.
export function readZipPart(buf: Buffer, name: string, maxBytes: number): Buffer | 'too_large' | 'missing' {
  const entries = readEntries(buf);
  const entry = entries?.find((e) => e.name === name);
  if (!entry) return 'missing';
  if (entry.size > maxBytes) return 'too_large';
  return readEntry(buf, entry, maxBytes) ?? 'too_large';
}

// Loại tệp Office nếu `buf` (toàn bộ tệp) là DOCX/XLSX/PPTX hợp lệ, không có macro; ngược lại null.
export function detectOffice(buf: Buffer): OfficeKind | null {
  if (!isZip(buf)) return null;
  const entries = readEntries(buf);
  if (!entries) return null;
  // Dự án VBA (macro) có thể nằm ở bất kỳ thư mục nào (word/, xl/, ppt/).
  if (entries.some((e) => /vbaProject\.bin$|vbaData\.xml$/i.test(e.name))) return null;
  const ct = entries.find((e) => e.name === '[Content_Types].xml');
  if (!ct) return null;
  const xml = readEntry(buf, ct)?.toString('utf8');
  if (!xml) return null;
  if (/macroEnabled|vbaProject|ms-office\.activeX/i.test(xml)) return null;
  const kinds = (Object.keys(MAIN_TYPES) as OfficeKind[]).filter((k) => xml.includes(`"${MAIN_TYPES[k]}"`));
  return kinds.length === 1 ? kinds[0] : null;
}
