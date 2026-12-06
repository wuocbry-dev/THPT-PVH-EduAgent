// Bước 54 – hàm THUẦN dàn chữ và cắt ảnh cho ảnh mạng xã hội (unit test với hàm đo giả). Tệp này KHÔNG import gì lúc chạy:
// worker vẽ ảnh nạp thẳng nó bằng URL (bản build .js, khi test .ts – Node 24 tự bỏ kiểu), giống bộ xếp thời khoá biểu.

export type Measure = (text: string, size: number) => number;

export class CardTextError extends Error {}

export const HEADLINE_TOO_LONG = 'Tiêu đề quá dài cho mẫu ảnh, hãy rút gọn';

// Ngắt chữ thành các dòng vừa `maxWidth`. Từ đơn quá dài thì cắt theo ký tự. `maxLines`: dòng cuối thêm "…" nếu còn chữ.
export function wrapLines(text: string, maxWidth: number, size: number, measure: Measure, maxLines = Infinity): { lines: string[]; overflow: boolean } {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let current = '';
  const push = (line: string) => lines.push(line);
  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (measure(candidate, size) <= maxWidth) {
      current = candidate;
      continue;
    }
    if (current) push(current);
    // Từ dài hơn cả dòng: cắt theo ký tự.
    if (measure(word, size) > maxWidth) {
      let piece = '';
      for (const ch of word) {
        if (measure(piece + ch, size) > maxWidth && piece) {
          push(piece);
          piece = ch;
        } else piece += ch;
      }
      current = piece;
    } else current = word;
  }
  if (current) push(current);
  if (lines.length <= maxLines) return { lines, overflow: false };
  const kept = lines.slice(0, maxLines);
  // Dòng cuối thêm "…": bỏ bớt TỪ cuối (không cắt giữa từ) cho tới khi vừa; dòng chỉ còn một từ quá dài mới cắt theo ký tự.
  let words2 = kept[maxLines - 1]!.split(' ');
  while (words2.length > 1 && measure(`${words2.join(' ')}…`, size) > maxWidth) words2 = words2.slice(0, -1);
  let last = words2.join(' ').replace(/[,;:.–-]+$/, '');
  while (last && measure(`${last}…`, size) > maxWidth) last = last.slice(0, -1).trimEnd();
  kept[maxLines - 1] = `${last}…`;
  return { lines: kept, overflow: true };
}

// Bước 55 – chia dòng cân (như CSS text-wrap: balance): giữ đúng số dòng của cách ngắt thường nhưng thu hẹp bề rộng tới
// mức nhỏ nhất còn giữ được số dòng đó, để dòng cuối không chỉ còn một chữ.
export function balanceLines(text: string, maxWidth: number, size: number, measure: Measure, maxLines = Infinity): { lines: string[]; overflow: boolean } {
  const base = wrapLines(text, maxWidth, size, measure, maxLines);
  if (base.overflow || base.lines.length < 2) return base;
  const n = base.lines.length;
  let lo = maxWidth * 0.4;
  let hi = maxWidth;
  for (let i = 0; i < 16; i++) {
    const mid = (lo + hi) / 2;
    const r = wrapLines(text, mid, size, measure);
    if (r.lines.length <= n) hi = mid;
    else lo = mid;
  }
  return wrapLines(text, hi, size, measure, maxLines);
}

// Tiêu đề: thử lần lượt các cỡ chữ (lớn → nhỏ) cho tới khi vừa `maxLines` dòng. Không cỡ nào vừa → lỗi tiếng Việt (không cắt
// bớt tiêu đề: tiêu đề bị cắt dễ sai nghĩa).
export function fitHeadline(text: string, opts: { sizes: readonly number[]; maxWidth: number; maxLines: number; measure: Measure }): { size: number; lines: string[] } {
  for (const size of opts.sizes) {
    const { lines, overflow } = wrapLines(text, opts.maxWidth, size, opts.measure);
    if (!overflow && lines.length <= opts.maxLines) return { size, lines };
  }
  throw new CardTextError(HEADLINE_TOO_LONG);
}

// Cắt ảnh phủ kín khung (object-fit: cover) quanh điểm giữa; trả vùng nguồn cần lấy.
export function coverCrop(srcW: number, srcH: number, boxW: number, boxH: number, focusY = 0.5): { sx: number; sy: number; sw: number; sh: number } {
  const scale = Math.max(boxW / srcW, boxH / srcH);
  const sw = boxW / scale;
  const sh = boxH / scale;
  const sx = (srcW - sw) / 2;
  const sy = Math.min(Math.max((srcH - sh) * focusY, 0), srcH - sh);
  return { sx, sy, sw, sh };
}

// Ảnh trọn trong khung (object-fit: contain), căn giữa.
export function containRect(srcW: number, srcH: number, boxW: number, boxH: number): { dx: number; dy: number; dw: number; dh: number } {
  const scale = Math.min(boxW / srcW, boxH / srcH);
  const dw = srcW * scale;
  const dh = srcH * scale;
  return { dx: (boxW - dw) / 2, dy: (boxH - dh) / 2, dw, dh };
}

// Lệch tỉ lệ nhiều (như fitMode của @pvh/shared): ảnh dọc trong khung ngang → trọn ảnh trên nền mờ của chính ảnh.
export function needsBackdrop(srcW: number, srcH: number, boxW: number, boxH: number): boolean {
  const ratio = srcW / srcH / (boxW / boxH);
  return ratio < 0.75 || ratio > 1.6;
}

// "20/11/2026" → { big: "20/11", small: "2026" }; không đúng dạng thì giữ nguyên ở dòng lớn.
export function splitDateLabel(label: string): { big: string; small: string } {
  const m = /^(\d{1,2}\/\d{1,2})\/(\d{4})$/.exec(label.trim());
  return m ? { big: m[1]!, small: m[2]! } : { big: label.trim(), small: '' };
}
