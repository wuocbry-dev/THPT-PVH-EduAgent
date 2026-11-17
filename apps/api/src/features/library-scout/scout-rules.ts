import {
  CITATION_MIN_VALID,
  CITATION_QUOTE_MAX,
  LIBRARY_SCOUT_HARD_MAX,
  normalizeSearch,
  SCOUT_FETCHES_PER_DOMAIN,
  SCOUT_FETCHES_PER_RUN,
  SCOUT_LINK_TEXT_MAX,
  SCOUT_MIN_RUN_BUDGET_USD,
  SCOUT_NO_RESULT_TEXT,
  SCOUT_PAGE_CHUNK,
  SCOUT_PAGE_LINKS,
  SCOUT_PER_DOMAIN_PER_RUN,
  SCOUT_PER_SUBJECT_PER_RUN,
  SCOUT_REQUEST_MAX_COUNT,
  scoutUnderstoodText,
  type AnswerKeyKind,
  type CandidatePointDto,
  type CandidateType,
  type LibraryReportReason,
  type LibraryStoreLevel,
} from '@pvh/shared';
import { sanitizeErrorMessage } from '../../common/utils/sanitize-error.js';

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

// ───────────── Bước 45: định hướng, đa dạng nguồn, hạn mức yêu cầu tay ─────────────

// Định hướng của lượt (ô chọn người dùng, hoặc hiểu từ ghi chú khi ô chọn trống). Là RÀNG BUỘC CỨNG: máy chủ kiểm trước khi tải.
export interface ScoutFilters {
  type: CandidateType | null;
  subjectId: string | null;
  subjectName: string | null;
  gradeLevel: number | null;
}

export const hasFilters = (f: ScoutFilters | null): f is ScoutFilters => !!f && (!!f.type || !!f.subjectId || !!f.gradeLevel);

// Đề xuất sai loại, sai môn, hoặc khối không khớp (gradeLevel khác và đối tượng khối không chứa) → lý do gửi lại cho AI.
export function requestMismatch(
  filters: ScoutFilters | null,
  c: { type: CandidateType; subjectId: string | null; gradeLevel: number | null; gradeLevels: readonly number[] },
): string | null {
  if (!hasFilters(filters)) return null;
  const wrongType = !!filters.type && c.type !== filters.type;
  const wrongSubject = !!filters.subjectId && c.subjectId !== filters.subjectId;
  const wrongGrade = !!filters.gradeLevel && c.gradeLevel !== filters.gradeLevel && !c.gradeLevels.includes(filters.gradeLevel);
  if (!wrongType && !wrongSubject && !wrongGrade) return null;
  const need = scoutUnderstoodText({ type: filters.type, subjectName: filters.subjectName, gradeLevel: filters.gradeLevel });
  return `Không đúng yêu cầu: cần ${need} – hãy tìm tài liệu khác`;
}

// Đếm trong MỘT lượt. Cách đếm (unit test ghi rõ):
//   - perSource: đề xuất được lưu (PENDING) + đề xuất bị bỏ SAU KHI đã tải tệp (DISCARDED vì sai trích dẫn), để AI không
//     "thử" mãi một nguồn; bị luật từ chối trước khi tải thì KHÔNG tính;
//   - perSubject, titles: chỉ đề xuất được lưu.
export interface DiversityState {
  perSource: Map<string, number>;
  perSubject: Map<string, number>;
  titles: string[];
}

export const newDiversity = (): DiversityState => ({ perSource: new Map(), perSubject: new Map(), titles: [] });

export interface DiversityCandidate {
  sourceId: string;
  sourceName: string;
  subjectId: string | null;
  subjectName: string | null;
  title: string;
}

// Cùng tác phẩm/đề: tên chuẩn hoá trùng, hoặc tên này nằm nguyên trong tên kia (đủ dài để không khớp nhầm).
export function sameWork(a: string, b: string): boolean {
  const x = citationText(a);
  const y = citationText(b);
  if (!x || !y) return false;
  if (x === y) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  return short.length >= 12 && ` ${long} `.includes(` ${short} `);
}

export function diversityProblem(state: DiversityState, c: DiversityCandidate, filters: ScoutFilters | null): string | null {
  if ((state.perSource.get(c.sourceId) ?? 0) >= SCOUT_PER_DOMAIN_PER_RUN) {
    return `Đã đủ ${SCOUT_PER_DOMAIN_PER_RUN} đề xuất từ ${c.sourceName} trong lượt này – hãy dùng nguồn khác`;
  }
  if (!filters?.subjectId && c.subjectId && (state.perSubject.get(c.subjectId) ?? 0) >= SCOUT_PER_SUBJECT_PER_RUN) {
    return `Đã đủ ${SCOUT_PER_SUBJECT_PER_RUN} đề xuất môn ${c.subjectName ?? 'này'} trong lượt này – hãy tìm môn khác`;
  }
  if (state.titles.some((t) => sameWork(t, c.title))) return 'Trùng tác phẩm/đề với một đề xuất khác trong lượt này – hãy tìm tài liệu khác';
  return null;
}

export function recordDiversity(state: DiversityState, c: DiversityCandidate, outcome: 'proposed' | 'discarded'): void {
  state.perSource.set(c.sourceId, (state.perSource.get(c.sourceId) ?? 0) + 1);
  if (outcome !== 'proposed') return;
  if (c.subjectId) state.perSubject.set(c.subjectId, (state.perSubject.get(c.subjectId) ?? 0) + 1);
  state.titles.push(c.title);
}

// Trần đề xuất mỗi ngày theo yêu cầu tay: nhỏ nhất giữa cấu hình và biến môi trường.
export const scoutManualMax = (setting: number, envMax: number): number => Math.max(0, Math.min(Number.isFinite(setting) ? setting : 0, envMax));

// Số được chạy: còn ít hơn số xin thì chạy với số còn lại (0 = hết).
export function manualGrant(requested: number, max: number, used: number): { count: number; remaining: number } {
  const remaining = Math.max(0, max - used);
  return { count: Math.max(0, Math.min(requested, remaining, SCOUT_REQUEST_MAX_COUNT)), remaining };
}

// Lỗi tải của một nguồn (hiện ở trang Nguồn tài liệu): không URL đầy đủ, một dòng, ≤ 200 ký tự.
export function cleanSourceError(message: string): string {
  return (
    sanitizeErrorMessage(message)
      .replace(/[a-z][a-z0-9+.-]*:\/\/\S+/gi, '[địa chỉ]')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 200) || 'Lỗi không rõ'
  );
}

// Lý do ghi vào lượt (hiện cho người bấm và ở "Lượt tìm gần đây"). null = không có gì đáng nói.
export function scoutRunReason(input: {
  trigger: 'AUTO' | 'MANUAL';
  failedReason: string | null;
  proposed: number;
  sourcesUsed: number;
  sourcesFailed: number;
  usedSourceNames: readonly string[];
}): string | null {
  const parts: string[] = [];
  if (input.failedReason) parts.push(input.failedReason);
  else if (input.proposed === 0) parts.push(input.trigger === 'MANUAL' ? SCOUT_NO_RESULT_TEXT : 'Không tìm được tài liệu mới đạt yêu cầu trong các nguồn được phép.');
  if (input.sourcesUsed === 1 && input.sourcesFailed >= 1) {
    parts.push(`Chỉ đọc được 1 nguồn (${input.usedSourceNames[0] ?? 'không rõ'}); các nguồn khác lỗi – xem trang Nguồn tài liệu.`);
  }
  return parts.length ? parts.join(' ').slice(0, 300) : null;
}

// ───────────── Bước 46: ngân sách, trần đọc, đọc theo đoạn, lịch tự động ─────────────

const cents = (usd: number) => Math.floor(usd * 100) / 100;

// Trần chi phí của MỘT lượt = min(env, số còn lại trong ngày của agent.library_scout_daily_cost_usd), làm tròn xuống tới cent.
export function scoutRunBudget(envMax: number, dailyCap: number, spentToday: number): number {
  const left = Math.max(0, (Number.isFinite(dailyCap) ? dailyCap : 0) - Math.max(0, spentToday));
  return Math.max(0, cents(Math.min(Math.max(0, envMax), left)));
}

export const budgetEnough = (runBudget: number) => runBudget >= SCOUT_MIN_RUN_BUDGET_USD;

// Số trang đã đọc trong lượt (đọc tiếp cùng trang – đã có trong bộ nhớ đệm của lượt – không tính thêm).
export interface FetchCounter {
  total: number;
  perSource: Map<string, number>;
}

export const newFetchCounter = (): FetchCounter => ({ total: 0, perSource: new Map() });

// Lý do không cho đọc thêm trang (null = được): tối đa 20 trang mỗi lượt, 8 trang mỗi nguồn.
export function fetchProblem(counter: FetchCounter, sourceId: string, sourceName: string): string | null {
  if (counter.total >= SCOUT_FETCHES_PER_RUN) {
    return `Đã đọc đủ ${SCOUT_FETCHES_PER_RUN} trang của lượt này – hãy đề xuất tài liệu đã thấy hoặc dừng`;
  }
  if ((counter.perSource.get(sourceId) ?? 0) >= SCOUT_FETCHES_PER_DOMAIN) {
    return `Đã đọc đủ ${SCOUT_FETCHES_PER_DOMAIN} trang của ${sourceName} – hãy đề xuất tài liệu đã thấy, dùng nguồn khác hoặc dừng`;
  }
  return null;
}

export function countFetch(counter: FetchCounter, sourceId: string): void {
  counter.total++;
  counter.perSource.set(sourceId, (counter.perSource.get(sourceId) ?? 0) + 1);
}

// Một đoạn chữ của trang cho AI (máy chủ vẫn giữ toàn văn để kiểm trích dẫn).
export function pageChunk(text: string, offset = 0, size = SCOUT_PAGE_CHUNK): { text: string; offset: number; nextOffset: number | null; totalChars: number } {
  const start = Math.min(Math.max(0, Math.floor(offset)), text.length);
  const end = Math.min(text.length, start + size);
  return { text: text.slice(start, end), offset: start, nextOffset: end < text.length ? end : null, totalChars: text.length };
}

// Liên kết gửi cho AI: bỏ trùng, ưu tiên link tệp, tối đa 40, chữ link ≤ 80 ký tự (người gọi đã lọc: link tệp hoặc cùng nguồn).
export function pickLinks<T extends { url: string; text: string; file: boolean }>(links: readonly T[], max = SCOUT_PAGE_LINKS): T[] {
  const seen = new Set<string>();
  const unique = links.filter((l) => !seen.has(l.url) && seen.add(l.url));
  return [...unique.filter((l) => l.file), ...unique.filter((l) => !l.file)].slice(0, max).map((l) => ({ ...l, text: l.text.slice(0, SCOUT_LINK_TEXT_MAX) }));
}

// Ngày giờ Việt Nam có chạy lượt tự động không: daily = mọi ngày, twice_weekly = thứ Hai và thứ Năm, off = không.
export function autoRunDue(schedule: string, now: Date): boolean {
  if (schedule === 'off') return false;
  if (schedule !== 'twice_weekly') return true;
  const weekday = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Ho_Chi_Minh', weekday: 'short' }).format(now);
  return weekday === 'Mon' || weekday === 'Thu';
}

// Lý do khi lượt dừng giữa chừng vì hết ngân sách lượt hoặc hết số vòng.
export function scoutStopReason(kind: 'BUDGET' | 'TURNS', proposed: number, budgetUsd: number, maxTurns: number): string {
  const why = kind === 'BUDGET' ? `Dừng vì hết ngân sách lượt (${budgetUsd.toFixed(2).replace('.', ',')} USD)` : `Dừng vì hết số vòng (${maxTurns})`;
  return proposed > 0 ? `${why} – đã đề xuất ${proposed}` : `${why} trước khi tìm được tài liệu phù hợp`;
}

// Liên kết trông như tệp tài liệu (để scout biết tải cái nào).
export const looksLikeFile = (url: string): boolean => /\.(pdf|mp3|mp4|webm)$/i.test(new URL(url).pathname);
