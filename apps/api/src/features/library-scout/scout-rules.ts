import {
  CITATION_MIN_VALID,
  CITATION_QUOTE_MAX,
  LIBRARY_SCOUT_HARD_MAX,
  normalizeSearch,
  type AnswerKeyKind,
  type CandidatePointDto,
  type CandidateType,
  type LibraryReportReason,
  type LibraryStoreLevel,
} from '@pvh/shared';

// Bước 44 – hàm thuần của trợ lý tìm tài liệu (unit test ở scout-rules.spec.ts): kiểm trích dẫn, mức lưu theo nguồn, đáp án
// đề thi, trần đề xuất mỗi ngày, ngưỡng tự ẩn. Mọi quyết định ở đây do CODE làm; AI chỉ đề xuất, không bao giờ được tin.

// Câu trích ngắn hơn ngần này ký tự (sau chuẩn hoá) không đủ làm bằng chứng.
export const CITATION_QUOTE_MIN = 15;

// Chuẩn hoá để so trích dẫn: bỏ dấu, chữ thường, mọi dấu câu/ký hiệu thành khoảng trắng, gộp khoảng trắng. PDF hay ngắt dòng
// và gạch nối giữa từ nên gạch nối đầu dòng cũng bỏ.
export function citationText(text: string): string {
  return normalizeSearch(text.replace(/-\s*\n\s*/g, ''))
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface CitationInput {
  text: string;
  page: number | null;
  quote: string;
}

// `pages`: chữ của từng trang (trang 1 = pages[0]). Mức LINK, tệp scan: một "trang" là chữ của trang nguồn (page rỗng hoặc 1).
export function verifyCitations(points: readonly CitationInput[], pages: readonly string[]): { valid: CandidatePointDto[]; dropped: number } {
  const normalized = pages.map(citationText);
  const valid: CandidatePointDto[] = [];
  let dropped = 0;
  const seen = new Set<string>();
  for (const p of points) {
    const quote = (p.quote ?? '').trim();
    const text = (p.text ?? '').trim();
    const q = citationText(quote);
    const index = pages.length === 1 && (p.page === null || p.page === 1) ? 0 : (p.page ?? 0) - 1;
    const ok =
      text.length > 0 &&
      quote.length <= CITATION_QUOTE_MAX &&
      q.length >= CITATION_QUOTE_MIN &&
      Number.isInteger(index) &&
      index >= 0 &&
      index < normalized.length &&
      ` ${normalized[index]} `.includes(` ${q} `) &&
      !seen.has(q);
    if (!ok) {
      dropped++;
      continue;
    }
    seen.add(q);
    valid.push({ text: text.slice(0, 300), page: pages.length === 1 ? (p.page ?? null) : p.page, quote });
  }
  return { valid, dropped };
}

export const enoughCitations = (valid: readonly unknown[]) => valid.length >= CITATION_MIN_VALID;

// Nguồn chỉ cho liên kết thì đề xuất "lưu tệp" cũng bị hạ thành liên kết.
export const effectiveLevel = (requested: LibraryStoreLevel, sourceMax: LibraryStoreLevel): LibraryStoreLevel =>
  requested === 'FILE' && sourceMax === 'FILE' ? 'FILE' : 'LINK';

// Đáp án đề thi: chỉ OFFICIAL khi là đề thi, có tệp đáp án tải được (đã băm) từ CÙNG nguồn chính thức. AI nói "có đáp án"
// mà không có tệp → NONE. Không bao giờ có đáp án do AI viết (không có trường nào nhận chữ đáp án).
export function answerKeyFor(type: CandidateType, answer: { sha256: string; sourceId: bigint } | null, sourceId: bigint): AnswerKeyKind {
  return type === 'EXAM' && answer !== null && answer.sourceId === sourceId && /^[0-9a-f]{64}$/.test(answer.sha256) ? 'OFFICIAL' : 'NONE';
}

// Trần đề xuất mỗi ngày: nhỏ nhất giữa cấu hình, biến môi trường và trần cứng 10.
export const scoutDailyMax = (setting: number, envMax: number): number =>
  Math.max(0, Math.min(Number.isFinite(setting) ? setting : 0, envMax, LIBRARY_SCOUT_HARD_MAX));

// Báo có vấn đề: đủ `threshold` người khác nhau, hoặc một nhân sự báo vi phạm bản quyền → tự ẩn.
export function reportsHide(reports: readonly { reporterId: string; reason: LibraryReportReason; staff: boolean }[], threshold: number): boolean {
  if (reports.some((r) => r.reason === 'COPYRIGHT' && r.staff)) return true;
  return new Set(reports.map((r) => r.reporterId)).size >= Math.max(1, threshold);
}

const DAY_MS = 24 * 60 * 60 * 1000;

// Link chết: 404/410 hai lần liên tiếp cách nhau ≥ 24 giờ → tự ẩn. Lỗi mạng/5xx không tính (không biết chắc). Còn sống → về 0.
export function deadLinkStep(
  prev: { failCount: number; failedAt: Date | null },
  status: number | 'error',
  now: Date,
): { failCount: number; failedAt: Date | null; hide: boolean } {
  if (status === 404 || status === 410) {
    if (prev.failCount >= 1 && prev.failedAt && now.getTime() - prev.failedAt.getTime() >= DAY_MS) {
      return { failCount: prev.failCount + 1, failedAt: prev.failedAt, hide: true };
    }
    return { failCount: Math.max(1, prev.failCount), failedAt: prev.failedAt ?? now, hide: false };
  }
  if (status === 'error' || status >= 500 || status === 429) return { ...prev, hide: false };
  return { failCount: 0, failedAt: null, hide: false };
}

// Văn bản chỉ đạo hết hiệu lực: câu trích (AI đưa) phải có cụm "hết hiệu lực/được thay thế/bãi bỏ/huỷ bỏ" và nằm nguyên văn
// trong chữ trang nguồn do CODE tải lại.
const SUPERSEDED_PHRASES = ['het hieu luc', 'duoc thay the', 'bi thay the', 'bai bo', 'huy bo', 'het hieu luc thi hanh'];

export function supersededConfirmed(pageText: string, quote: string): boolean {
  const q = citationText(quote);
  if (q.length < CITATION_QUOTE_MIN || quote.length > CITATION_QUOTE_MAX) return false;
  if (!SUPERSEDED_PHRASES.some((p) => ` ${q} `.includes(` ${p} `))) return false;
  return ` ${citationText(pageText)} `.includes(` ${q} `);
}

// Chữ trang HTML: bỏ script/style/thẻ, giữ xuống dòng theo khối; liên kết tệp (PDF, …) gom riêng (URL tuyệt đối).
export function htmlToText(html: string, baseUrl: string): { title: string; text: string; links: { url: string; text: string }[] } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  const links: { url: string; text: string }[] = [];
  const linkRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  for (let m = linkRe.exec(html); m && links.length < 200; m = linkRe.exec(html)) {
    const href = decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!href || /^(javascript|mailto|tel|data):/i.test(href)) continue;
    try {
      const url = new URL(href, baseUrl);
      url.hash = '';
      links.push({ url: url.toString(), text: stripTags(m[4]).slice(0, 200) });
    } catch {
      // bỏ liên kết hỏng
    }
  }
  const body = html
    .replace(/<(script|style|noscript|template|svg)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|tr|h[1-6]|section|article|table|br)\s*>|<br\s*\/?>/gi, '\n');
  return { title: stripTags(title).slice(0, 300), text: stripTags(body), links };
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ' '))
    .replace(/[ \t\f\v ]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, code: string) => {
    if (code[0] === '#') {
      const n = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
      return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : ' ';
    }
    return ENTITIES[code.toLowerCase()] ?? all;
  });
}

// Liên kết trông như tệp tài liệu (để scout biết tải cái nào).
export const looksLikeFile = (url: string): boolean => /\.(pdf|mp3|mp4|webm)$/i.test(new URL(url).pathname);
