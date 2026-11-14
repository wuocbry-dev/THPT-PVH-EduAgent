import { normalizeSearch } from '@pvh/shared';

// Bước 41 – hàm thuần cho chỉ mục chữ của Thư viện số (Trợ lý học tập, nháp câu hỏi trắc nghiệm). Không dùng embedding:
// chia đoạn theo trang, tìm không dấu bằng LIKE trên `search_text` (index pg_trgm), xếp hạng theo số cụm từ khớp.

export const CHUNK_SIZE = 1200;
export const CHUNK_OVERLAP = 150;

// Chuỗi tìm của một đoạn: bỏ dấu, chỉ giữ a–z/số, mọi ký tự khác thành một khoảng trắng (cùng cách tách với searchTerms).
export const chunkSearchText = (text: string): string =>
  normalizeSearch(text)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

export interface PageChunk {
  page: number;
  seq: number;
  text: string;
  // Số ký tự đầu đoạn lặp lại từ đoạn trước (cùng trang): ghép lại trang = nối text.slice(overlapChars).
  overlapChars: number;
  searchText: string;
}

// Vị trí cắt trong `text` (≤ size): ưu tiên hết đoạn văn, rồi hết câu, xuống dòng, khoảng trắng; không cắt quá sớm (< 60%).
function cutAt(text: string, size: number): number {
  if (text.length <= size) return text.length;
  const min = Math.floor(size * 0.6);
  const window = text.slice(0, size);
  for (const re of [/\n\n/g, /[.!?…]["”')]?\s/g, /\n/g, /\s/g]) {
    let best = -1;
    for (const m of window.matchAll(re)) {
      const end = m.index + m[0].length;
      if (end >= min) best = end;
    }
    if (best > 0) return best;
  }
  return size;
}

// Đầu phần gối của đoạn sau: lùi `overlap` ký tự từ chỗ cắt rồi tiến tới hết từ đang dở (không bắt đầu giữa chữ).
function overlapStart(text: string, end: number, overlap: number): number {
  if (overlap <= 0) return end;
  const from = Math.max(0, end - overlap);
  if (from === 0) return 0;
  const ws = text.slice(from, end).search(/\s/);
  return ws >= 0 ? from + ws + 1 : end;
}

// Chia chữ từng trang thành đoạn ≤ size ký tự, gối đầu ~overlap ký tự, không vắt qua trang. Trang trống bị bỏ.
export function chunkPages(pages: readonly string[], size = CHUNK_SIZE, overlap = CHUNK_OVERLAP): PageChunk[] {
  const out: PageChunk[] = [];
  pages.forEach((raw, i) => {
    const text = raw.trim();
    let pos = 0;
    let carried = 0;
    while (pos < text.length) {
      const end = pos + cutAt(text.slice(pos), size - carried);
      const chunk = text.slice(pos - carried, end);
      out.push({ page: i + 1, seq: out.length, text: chunk, overlapChars: carried, searchText: chunkSearchText(chunk) });
      if (end >= text.length) break;
      carried = end - overlapStart(text, end, overlap);
      if (carried >= size) carried = 0;
      pos = end;
    }
  });
  return out;
}

// Ghép lại chữ từ các đoạn liên tiếp (bỏ phần gối), dùng khi lấy chữ của một khoảng trang.
export function joinChunks(chunks: readonly { text: string; overlapChars: number }[]): string {
  return chunks.map((c) => c.text.slice(c.overlapChars)).join('');
}

// Từ hỏi/đệm thường gặp (đã bỏ dấu) không giúp tìm đoạn văn. Giữ ít, vì nhiều âm tiết bỏ dấu trùng nhau (co = có/cơ/cô).
const STOP_WORDS = new Set([
  'la', 'gi', 'nao', 'sao', 'tai', 'em', 'toi', 'minh', 'ban', 'hay', 'giup', 'giai', 'thich', 'cho', 'hoi', 'oi', 'nhe',
  'a', 'ha', 'voi', 'va', 'cua', 'cac', 'nhung', 'mot', 'duoc', 'khong', 'thi', 'ma', 'nay', 'the', 'nhu', 've', 'vay',
]);
export const MAX_SEARCH_TERMS = 16;

export interface SearchTerm {
  term: string;
  weight: number;
}

// Cụm tìm từ câu hỏi: cặp âm tiết liền nhau (trọng số 3) và từng âm tiết (trọng số 1), đã bỏ dấu, chỉ chữ thường a–z/số.
// Chỉ gồm [a-z0-9 ] nên đưa vào LIKE không cần thoát ký tự.
export function searchTerms(query: string): SearchTerm[] {
  const words = normalizeSearch(query)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  const content = words.filter((w) => !STOP_WORDS.has(w));
  const base = content.length > 0 ? content : words;
  const terms: SearchTerm[] = [];
  const add = (term: string, weight: number) => {
    if (!terms.some((t) => t.term === term)) terms.push({ term, weight });
  };
  for (let i = 0; i + 1 < base.length; i++) add(`${base[i]} ${base[i + 1]}`, 3);
  for (const w of base) if (w.length >= 2 || /\d/.test(w)) add(w, 1);
  return terms.slice(0, MAX_SEARCH_TERMS);
}
