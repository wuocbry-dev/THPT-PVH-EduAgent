// Bước 45 – thủ thư/BGH yêu cầu trợ lý thư viện đề xuất thêm: số lượng, định hướng (môn/khối/loại) và MỘT ô ghi chú ngắn.
// Hàm thuần dùng chung web (hiểu ghi chú ngay khi gõ, tự điền ô chọn) và API (kiểm lại, tách trường đưa vào prompt).
// Ghi chú là chữ người dùng gõ: chỉ mô tả tài liệu cần tìm; nguyên văn KHÔNG BAO GIỜ vào prompt hay audit.

import { CANDIDATE_TYPE_NAMES, type CandidateType } from './library-scout.js';
import { normalizeSearch } from './library.js';

export const SCOUT_NOTE_MAX = 150;
export const SCOUT_REQUEST_MAX_COUNT = 5;
// Mỗi lượt tối đa ngần này đề xuất từ cùng một nguồn (tên miền, kể cả tên miền con), áp dụng cả lượt tự động.
export const SCOUT_PER_DOMAIN_PER_RUN = 2;
// Lượt không chọn môn: tối đa ngần này đề xuất cùng một môn.
export const SCOUT_PER_SUBJECT_PER_RUN = 2;
export const SCOUT_MANUAL_DAILY_DEFAULT = 10;
export const SCOUT_MANUAL_PER_USER_DEFAULT = 3;
// Lượt QUEUED/RUNNING quá ngần này phút thì bị dọn (FAILED, hoàn lượt bấm).
export const SCOUT_RUN_STALE_MIN = 20;
// Lượt tự động trùng lúc lượt tay đang chạy: ghi SKIPPED rồi thử lại MỘT lần sau ngần này phút.
export const SCOUT_AUTO_RETRY_MIN = 30;
// Nguồn lỗi liên tiếp từ ngần này lần thì gắn nhãn cảnh báo (không tự tắt nguồn).
export const SCOUT_SOURCE_FAIL_WARN = 5;

// ───────────── Bước 46: ngân sách, đọc gọn, lịch tự động ─────────────

// Trần mỗi lượt = min(LIBRARY_SCOUT_RUN_BUDGET_USD, số còn lại trong ngày); còn dưới mức này thì không chạy.
export const SCOUT_MIN_RUN_BUDGET_USD = 0.05;
export const SCOUT_LOW_BUDGET_TEXT = 'Đã dùng gần hết ngân sách hôm nay của trợ lý thư viện';
// Mỗi lần đọc trang trả tối đa ngần này ký tự (tham số offset để đọc tiếp) và ngần này liên kết.
export const SCOUT_PAGE_CHUNK = 6_000;
export const SCOUT_PAGE_LINKS = 40;
export const SCOUT_LINK_TEXT_MAX = 80;
// Trần đọc trang mỗi lượt (đọc tiếp cùng trang không tính thêm).
export const SCOUT_FETCHES_PER_RUN = 20;
export const SCOUT_FETCHES_PER_DOMAIN = 8;

export const SCOUT_AUTO_SCHEDULES = ['daily', 'twice_weekly', 'off'] as const;
export type ScoutAutoSchedule = (typeof SCOUT_AUTO_SCHEDULES)[number];
export const SCOUT_AUTO_SCHEDULE_NAMES: Record<ScoutAutoSchedule, string> = {
  daily: 'Mỗi ngày',
  twice_weekly: 'Thứ Hai và thứ Năm',
  off: 'Tắt (chỉ bấm tay)',
};

// Cách một lượt kết thúc (lưu ở library_scout_runs.end_kind).
export const SCOUT_RUN_END_KINDS = ['COMPLETED', 'BUDGET', 'TURNS', 'ERROR', 'BLOCKED'] as const;
export type ScoutRunEndKind = (typeof SCOUT_RUN_END_KINDS)[number];
export const SCOUT_RUN_END_NAMES: Record<ScoutRunEndKind, string> = {
  COMPLETED: 'Xong bình thường',
  BUDGET: 'Dừng vì hết ngân sách lượt',
  TURNS: 'Dừng vì hết số vòng',
  ERROR: 'Lỗi',
  BLOCKED: 'Bị chặn trước khi chạy',
};

// "Lượt tự động: mỗi ngày lúc 02:30" (trang Đề xuất từ trợ lý).
export function scoutScheduleText(schedule: ScoutAutoSchedule, time: string): string {
  if (schedule === 'off') return 'Lượt tự động: tắt (chỉ khi bấm "Yêu cầu đề xuất thêm")';
  return `Lượt tự động: ${schedule === 'daily' ? 'mỗi ngày' : 'thứ Hai và thứ Năm'} lúc ${time}`;
}

// Số tiền USD kiểu Việt Nam: "0,42 USD".
export const formatUsd = (usd: number, digits = 2) => `${usd.toFixed(digits).replace('.', ',')} USD`;
// Từ khoá tách từ ghi chú (vẫn là chữ người dùng gõ): tối đa 8 từ, mỗi từ ≤ 30 ký tự.
export const SCOUT_KEYWORDS_MAX = 8;
export const SCOUT_KEYWORD_LEN_MAX = 30;

export const SCOUT_NOTE_HINT = 'Ghi chú chỉ mô tả tài liệu cần tìm, ví dụ: đề thi tốt nghiệp môn Sử 2025';
export const SCOUT_NOTE_EXAMPLES = ['đề thi tốt nghiệp môn Sử 2025', 'truyện ngắn đọc thêm lớp 11', 'thông tư về đánh giá học sinh'] as const;
export const SCOUT_NO_RESULT_TEXT =
  'Không tìm thấy tài liệu phù hợp với yêu cầu trong các nguồn được phép. Thử bỏ bớt điều kiện hoặc thêm nguồn ở trang Nguồn tài liệu.';

export const SCOUT_RUN_TRIGGERS = ['AUTO', 'MANUAL'] as const;
export type ScoutRunTrigger = (typeof SCOUT_RUN_TRIGGERS)[number];
export const SCOUT_RUN_STATUSES = ['QUEUED', 'RUNNING', 'DONE', 'FAILED', 'SKIPPED'] as const;
export type ScoutRunStatus = (typeof SCOUT_RUN_STATUSES)[number];
export const SCOUT_RUN_STATUS_NAMES: Record<ScoutRunStatus, string> = {
  QUEUED: 'Đang chờ',
  RUNNING: 'Đang tìm',
  DONE: 'Xong',
  FAILED: 'Lỗi',
  SKIPPED: 'Bỏ qua',
};

// ───────────── Chuẩn hoá và từ chối ─────────────

// NFC; bỏ ký tự vô hình (zero-width, bidi, BOM, gạch nối mềm – nhóm Unicode Cf); ký tự điều khiển (xuống dòng, tab…) thành
// khoảng trắng; ngoặc kép/đơn kiểu chữ in và gạch ngang dài về dạng thường; gộp khoảng trắng, cắt hai đầu (một dòng).
export function normalizeScoutNote(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/\p{Cf}/gu, '')
    .replace(/\p{Cc}/gu, ' ')
    .replace(/[“”„‟«»]/g, '"')
    .replace(/[‘’‚‛`´]/g, "'")
    .replace(/[‐‑‒–—―]/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
}

// Tên miền phổ biến (để "abc.vn", "moet.gov.vn" bị chặn mà "TP.HCM" vẫn được).
const TLD = '(?:vn|com|net|org|edu|gov|info|io|me|co|uk|us|xyz|site|online|top|biz|app|dev|ai|ly|to|tk|ml|ga|cf|gq|ru|cn|jp|kr|de|fr|link|click|store|shop)';
const LINK_RE = new RegExp(`https?:|ftp:|www\\.|@|://|(?:^|[^\\p{L}\\p{N}])[\\p{L}\\p{N}-]+(?:\\.[\\p{L}\\p{N}-]+)*\\.${TLD}(?![\\p{L}\\p{N}])`, 'iu');
// Chữ (kể cả tiếng Việt có dấu), số, khoảng trắng và , . - ( ) / : ; ' " & (thêm & cho tên viết tắt như "GDKT&PL").
const ALLOWED_RE = /^[\p{L}\p{M}\p{N} ,.\-()/:;'"&]*$/u;

// Lý do từ chối ghi chú ĐÃ chuẩn hoá (null = được). API kiểm thêm tín hiệu chèn lệnh (injectionSignals của bước 27).
export function scoutNoteProblem(note: string): string | null {
  if (note.length > SCOUT_NOTE_MAX) return `Ghi chú tối đa ${SCOUT_NOTE_MAX} ký tự. ${SCOUT_NOTE_HINT}`;
  if (LINK_RE.test(note)) return `Ghi chú không chứa liên kết, tên miền hay email (nguồn chọn ở trang Nguồn tài liệu). ${SCOUT_NOTE_HINT}`;
  if (!ALLOWED_RE.test(note)) return `Ghi chú có ký tự không được dùng. ${SCOUT_NOTE_HINT}`;
  return null;
}

// ───────────── Hiểu ghi chú ─────────────

export interface ScoutSubjectRef {
  id: string;
  name: string;
  code: string;
}

export interface ScoutNoteParse {
  type?: CandidateType;
  subjectId?: string;
  gradeLevel?: number;
  year?: number;
  exam?: string;
  // Phần còn lại (đã bỏ từ dừng và các từ đã hiểu), giữ nguyên chữ người dùng gõ: chỉ là gợi ý cho trợ lý.
  keywords: string[];
}

// Bí danh môn (không dấu) → tên môn chuẩn (không dấu) có thể khớp. Chỉ khớp môn đang có trong danh sách môn của trường.
// Bí danh nhiều âm tiết (khó nhầm) khớp ở mọi chỗ trong câu.
export const SUBJECT_ALIASES: Readonly<Record<string, readonly string[]>> = {
  'lich su': ['lich su'],
  'ngu van': ['ngu van'],
  'van hoc': ['ngu van'],
  'tieng anh': ['tieng anh'],
  'anh van': ['tieng anh'],
  'ngoai ngu': ['tieng anh'],
  'vat li': ['vat li', 'vat ly'],
  'vat ly': ['vat li', 'vat ly'],
  'hoa hoc': ['hoa hoc'],
  'sinh hoc': ['sinh hoc'],
  'tin hoc': ['tin hoc'],
  'dia li': ['dia li', 'dia ly'],
  'dia ly': ['dia li', 'dia ly'],
  gdcd: ['giao duc kinh te va phap luat', 'giao duc cong dan'],
  gdktpl: ['giao duc kinh te va phap luat'],
  'gdkt pl': ['giao duc kinh te va phap luat'],
  'kinh te phap luat': ['giao duc kinh te va phap luat'],
  'kinh te va phap luat': ['giao duc kinh te va phap luat'],
  'giao duc cong dan': ['giao duc kinh te va phap luat', 'giao duc cong dan'],
  'cong nghe': ['cong nghe'],
  'the duc': ['giao duc the chat'],
  gdtc: ['giao duc the chat'],
  'quoc phong': ['giao duc quoc phong va an ninh'],
  gdqp: ['giao duc quoc phong va an ninh'],
  gdqpan: ['giao duc quoc phong va an ninh'],
  'trai nghiem': ['hoat dong trai nghiem huong nghiep'],
  hdtn: ['hoat dong trai nghiem huong nghiep'],
  gddp: ['noi dung giao duc cua dia phuong'],
  'giao duc dia phuong': ['noi dung giao duc cua dia phuong'],
};

// Bí danh một âm tiết (dễ nhầm: "toàn quốc", "hình ảnh", "học sinh", "văn bản"…): chỉ khớp ngay sau "môn"/"đề thi"/"đề kiểm
// tra"…, hoặc ngay trước "lớp/khối/10/11/12". Người gõ có dấu thì chữ phải đúng dấu (vd. "toán", không phải "toàn").
// `notAfter`: từ đứng trước làm thành từ ghép khác nghĩa ("học sinh", "hình ảnh", "tự tin", "văn hoá"…).
const SHORT_ALIASES: Readonly<Record<string, { names: readonly string[]; accents: readonly string[]; notAfter?: readonly string[] }>> = {
  toan: { names: ['toan'], accents: ['toán'], notAfter: ['an', 'hoan', 'bao'] },
  van: { names: ['ngu van'], accents: ['văn'], notAfter: ['cong', 'tan', 'bai'] },
  anh: { names: ['tieng anh'], accents: ['anh'], notAfter: ['hinh', 'phan', 'quang', 'nhan'] },
  su: { names: ['lich su'], accents: ['sử'], notAfter: ['giao', 'nu', 'hinh', 'dan'] },
  dia: { names: ['dia li', 'dia ly'], accents: ['địa'], notAfter: ['dat', 'thien'] },
  ly: { names: ['vat li', 'vat ly'], accents: ['lý', 'lí'], notAfter: ['quan', 'xu', 'tam', 'dai', 'ly'] },
  li: { names: ['vat li', 'vat ly'], accents: ['lý', 'lí'], notAfter: ['quan', 'xu', 'tam', 'dai'] },
  hoa: { names: ['hoa hoc'], accents: ['hóa', 'hoá'], notAfter: ['van', 'bien', 'chuyen', 'tien', 'so', 'minh', 'cong', 'hien'] },
  sinh: { names: ['sinh hoc'], accents: ['sinh'], notAfter: ['hoc', 'giang', 've', 'phat', 'nam', 'thi'] },
  tin: { names: ['tin hoc'], accents: ['tin'], notAfter: ['thong', 'tu', 'niem', 'tam', 'uy'] },
};
const SHORT_BEFORE = [['mon'], ['de', 'thi'], ['de', 'kiem', 'tra'], ['de', 'minh', 'hoa'], ['de', 'on', 'tap'], ['de', 'cuong'], ['sach'], ['bai', 'giang']];

// Loại tài liệu: cụm (không dấu) theo thứ tự ưu tiên; cụm mạnh trước cụm chung chung ("hướng dẫn", "văn bản", "sách").
const TYPE_PHRASES: readonly [string, CandidateType][] = [
  ['de thi', 'EXAM'],
  ['de kiem tra', 'EXAM'],
  ['de minh hoa', 'EXAM'],
  ['de khao sat', 'EXAM'],
  ['thong tu', 'GUIDANCE'],
  ['cong van', 'GUIDANCE'],
  ['nghi dinh', 'GUIDANCE'],
  ['quyet dinh', 'GUIDANCE'],
  ['chi thi', 'GUIDANCE'],
  ['sach giao khoa', 'LEARNING'],
  ['bai giang', 'LEARNING'],
  ['hoc lieu', 'LEARNING'],
  ['on tap', 'LEARNING'],
  ['on thi', 'LEARNING'],
  ['chuyen de', 'LEARNING'],
  ['de cuong', 'LEARNING'],
  ['doc hieu', 'LEARNING'],
  ['van ban', 'GUIDANCE'],
  ['huong dan', 'GUIDANCE'],
  ['doc them', 'READING'],
  ['tac pham', 'READING'],
  ['tieu thuyet', 'READING'],
  ['truyen', 'READING'],
  ['bai tho', 'READING'],
  ['tho ca', 'READING'],
  ['sach', 'READING'],
];
// Ngữ cảnh làm cụm loại sai nghĩa (không dấu): "chính sách", "truyền thông/thống", "nước sạch"…
const TYPE_FALSE_FRIENDS: Readonly<Record<string, { before?: readonly string[]; after?: readonly string[] }>> = {
  sach: { before: ['chinh', 'nuoc', 'lam', 've'], after: ['se'] },
  truyen: { after: ['thong', 'tai', 'dat', 'nhiem', 'hinh', 'dong', 'dan', 'thu', 'mau'] },
};

const EXAMS: readonly [string[], string, number | null][] = [
  [['tot', 'nghiep', 'thpt'], 'Tốt nghiệp THPT', 12],
  [['thpt', 'quoc', 'gia'], 'Tốt nghiệp THPT', 12],
  [['tn', 'thpt'], 'Tốt nghiệp THPT', 12],
  [['tot', 'nghiep'], 'Tốt nghiệp THPT', 12],
  [['danh', 'gia', 'nang', 'luc'], 'Đánh giá năng lực', null],
  [['dgnl'], 'Đánh giá năng lực', null],
  [['hoc', 'sinh', 'gioi'], 'Học sinh giỏi', null],
  [['hsg'], 'Học sinh giỏi', null],
];

// Từ dừng (không dấu): không giúp tìm tài liệu.
const STOPWORDS = new Set([
  'mon', 'cho', 've', 'cua', 'cac', 'nhung', 'va', 'voi', 'tim', 'can', 'giup', 'toi', 'minh', 'mot', 'so', 'nam', 'lop', 'khoi',
  'hay', 'nao', 'la', 'co', 'duoc', 'nhe', 'a', 'oi', 'the', 'em', 'moi', 'tai', 'lieu', 'trong', 'theo', 'de', 'thi', 'thpt', 'xin',
  'vui', 'long', 'them',
]);

const plainWord = (word: string) => normalizeSearch(word).replace(/[^a-z0-9]/g, '');
const hasAccent = (word: string) => plainWord(word) !== word.toLowerCase().replace(/[^a-z0-9]/g, '') || /[đĐ]/.test(word);

function findAt(plain: readonly string[], phrase: readonly string[], used: ReadonlySet<number>, from = 0): number {
  outer: for (let i = from; i + phrase.length <= plain.length; i++) {
    for (let j = 0; j < phrase.length; j++) if (plain[i + j] !== phrase[j] || used.has(i + j)) continue outer;
    return i;
  }
  return -1;
}

function endsWith(plain: readonly string[], at: number, phrase: readonly string[]): boolean {
  const start = at - phrase.length;
  return start >= 0 && phrase.every((w, j) => plain[start + j] === w);
}

// Hiểu ghi chú: loại, môn, khối, năm, kỳ thi + từ khoá còn lại. So không dấu; môn chỉ trong `subjects` của trường.
// Ghi chú nhắc HAI môn khác nhau thì không chọn môn nào (định hướng cứng sai còn tệ hơn không có).
export function parseScoutNote(note: string, subjects: readonly ScoutSubjectRef[], now = new Date()): ScoutNoteParse {
  const words = normalizeScoutNote(note)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
  const plain = words.map(plainWord);
  const used = new Set<number>();
  const mark = (at: number, length: number) => {
    for (let k = 0; k < length; k++) used.add(at + k);
  };
  const result: ScoutNoteParse = { keywords: [] };

  // Kỳ thi (trước loại, vì "học sinh giỏi" không được thành "học sinh" + …).
  for (const [phrase, name, grade] of EXAMS) {
    const at = findAt(plain, phrase, used);
    if (at < 0) continue;
    result.exam ??= name;
    if (grade) result.gradeLevel ??= grade;
    mark(at, phrase.length);
  }

  // Loại.
  for (const [text, type] of TYPE_PHRASES) {
    const phrase = text.split(' ');
    for (let at = findAt(plain, phrase, used); at >= 0; at = findAt(plain, phrase, used, at + 1)) {
      const friends = TYPE_FALSE_FRIENDS[text];
      if (friends?.before?.includes(plain[at - 1] ?? '') || friends?.after?.includes(plain[at + phrase.length] ?? '')) continue;
      result.type ??= type;
      mark(at, phrase.length);
    }
  }

  // Môn. Tên môn MỘT âm tiết ("Toán") chỉ khớp theo luật bí danh ngắn bên dưới.
  const byName = new Map(subjects.map((s) => [normalizeSearch(s.name).replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim(), s]));
  const found = new Map<string, ScoutSubjectRef>();
  const subjectWords: number[] = [];
  const take = (names: readonly string[], at: number, length: number) => {
    const subject = names.map((n) => byName.get(n)).find((s) => s !== undefined);
    if (!subject) return;
    found.set(subject.id, subject);
    mark(at, length);
    for (let k = 0; k < length; k++) subjectWords.push(at + k);
  };
  const longPhrases = [...new Set([...[...byName.keys()].filter((n) => n.includes(' ')), ...Object.keys(SUBJECT_ALIASES)])].sort(
    (a, b) => b.length - a.length,
  );
  for (const text of longPhrases) {
    const phrase = text.split(' ');
    for (let at = findAt(plain, phrase, used); at >= 0; at = findAt(plain, phrase, used, at + 1)) {
      take(SUBJECT_ALIASES[text] ?? [text], at, phrase.length);
    }
  }
  for (let i = 0; i < plain.length; i++) {
    const alias = SHORT_ALIASES[plain[i]];
    if (!alias || used.has(i)) continue;
    if (hasAccent(words[i]) && !alias.accents.includes(words[i].toLowerCase())) continue;
    if (alias.notAfter?.includes(plain[i - 1] ?? '')) continue;
    const before = SHORT_BEFORE.some((p) => endsWith(plain, i, p));
    const after = ['lop', 'khoi', '10', '11', '12'].includes(plain[i + 1] ?? '');
    if (before || after) take(alias.names, i, 1);
  }
  if (found.size === 1) {
    result.subjectId = [...found.keys()][0];
  } else {
    // Nhắc nhiều môn: không chọn môn nào, các chữ đó quay lại làm từ khoá.
    for (const i of subjectWords) used.delete(i);
  }

  // Khối: "lớp 12", "khối 11", "12" ngay sau tên môn ("Toán 12").
  for (let i = 0; i < plain.length; i++) {
    const grade = Number(plain[i]);
    if (![10, 11, 12].includes(grade) || used.has(i)) continue;
    const prev = plain[i - 1] ?? '';
    if (prev === 'lop' || prev === 'khoi' || (result.subjectId !== undefined && subjectWords.includes(i - 1))) {
      result.gradeLevel = grade;
      used.add(i);
    }
  }

  // Năm: 2000 → năm hiện tại + 1; "2024-2025" lấy năm lớn hơn.
  const maxYear = now.getFullYear() + 1;
  for (let i = 0; i < plain.length; i++) {
    const year = /^\d{4}$/.test(plain[i]) ? Number(plain[i]) : 0;
    if (year >= 2000 && year <= maxYear) {
      result.year = Math.max(result.year ?? 0, year);
      used.add(i);
    }
  }

  // Từ khoá: phần còn lại, bỏ từ dừng, giữ chữ người dùng gõ. "nam" chỉ là từ dừng khi là "năm" (hoặc đứng trước số),
  // để tên riêng như "Nam Cao" vẫn là từ khoá.
  const stop = (i: number) =>
    plain[i] === 'nam' ? words[i].toLowerCase() === 'năm' || /^\d/.test(plain[i + 1] ?? '') : STOPWORDS.has(plain[i]);
  for (let i = 0; i < words.length && result.keywords.length < SCOUT_KEYWORDS_MAX; i++) {
    if (used.has(i) || stop(i) || plain[i].length === 0) continue;
    const word = words[i].slice(0, SCOUT_KEYWORD_LEN_MAX);
    if (!result.keywords.some((k) => k.toLowerCase() === word.toLowerCase())) result.keywords.push(word);
  }
  return result;
}

export interface ScoutFilterChoice {
  type?: CandidateType | null;
  subjectId?: string | null;
  gradeLevel?: number | null;
}

// Ô chọn người dùng đã chọn > kết quả hiểu từ ghi chú. Trả định hướng cứng và các ô được điền từ ghi chú.
export function mergeScoutFilters(
  selected: ScoutFilterChoice,
  parsed: ScoutNoteParse | null,
): { type: CandidateType | null; subjectId: string | null; gradeLevel: number | null; fromNote: ('type' | 'subjectId' | 'gradeLevel')[] } {
  const fromNote: ('type' | 'subjectId' | 'gradeLevel')[] = [];
  const pick = <K extends 'type' | 'subjectId' | 'gradeLevel'>(key: K) => {
    const chosen = selected[key];
    if (chosen !== undefined && chosen !== null) return chosen;
    const guessed = parsed?.[key];
    if (guessed === undefined) return null;
    fromNote.push(key);
    return guessed;
  };
  const type = pick('type') as CandidateType | null;
  const subjectId = pick('subjectId') as string | null;
  const gradeLevel = pick('gradeLevel') as number | null;
  return { type, subjectId, gradeLevel, fromNote };
}

// "Đề thi · Lịch sử · Khối 12 · 2025 · Tốt nghiệp THPT" (null khi không hiểu được gì).
export function scoutUnderstoodText(input: { type?: CandidateType | null; subjectName?: string | null; gradeLevel?: number | null; year?: number | null; exam?: string | null }): string | null {
  const parts = [
    input.type ? CANDIDATE_TYPE_NAMES[input.type] : null,
    input.subjectName ?? null,
    input.gradeLevel ? `Khối ${input.gradeLevel}` : null,
    input.year ? String(input.year) : null,
    input.exam ?? null,
  ].filter((p): p is string => !!p);
  return parts.length ? parts.join(' · ') : null;
}

// ───────────── DTO ─────────────

export interface ScoutRequestInput {
  count: number;
  subjectId?: string | null;
  gradeLevel?: number | null;
  type?: CandidateType | null;
  note?: string | null;
}

export interface ScoutRequestResultDto {
  runId: string;
  requested: number;
  count: number;
  // Trần toàn trường còn ít hơn số xin: chạy với số còn lại và nói rõ.
  notice: string | null;
  type: CandidateType | null;
  subjectId: string | null;
  gradeLevel: number | null;
  understood: string | null;
}

export interface ScoutRunDto {
  id: string;
  trigger: ScoutRunTrigger;
  status: ScoutRunStatus;
  requestedByName: string | null;
  mine: boolean;
  requested: number;
  count: number;
  type: CandidateType | null;
  subjectName: string | null;
  gradeLevel: number | null;
  note: string | null;
  proposed: number;
  discarded: number;
  rejectedByRules: number;
  sourcesUsed: number;
  sourcesFailed: number;
  reason: string | null;
  createdAt: string;
  startedAt: string | null;
  finishedAt: string | null;
  // Bước 46: chi phí (ước tính theo giá Anthropic), số vòng, model, cách kết thúc; null với lượt bỏ qua/chưa xong.
  costUsd: number | null;
  turns: number | null;
  model: string | null;
  endKind: ScoutRunEndKind | null;
}

export interface ScoutRequestStatusDto {
  enabled: boolean;
  active: ScoutRunDto | null;
  // Còn lại hôm nay (giờ Việt Nam): số đề xuất toàn trường theo yêu cầu, số lần bấm của chính người hỏi.
  remaining: { school: number; schoolMax: number; mine: number; mineMax: number };
  maxPerRun: number;
  recent: ScoutRunDto[];
  // Danh sách môn để web tự hiểu ghi chú (thủ thư có thể không có quyền đọc học vụ).
  subjects: ScoutSubjectRef[];
  // Bước 46: trần mỗi lượt hiện tại (min(env, còn lại trong ngày)), đã dùng hôm nay / trần ngày của trợ lý thư viện.
  budget: { runMaxUsd: number; spentTodayUsd: number; dailyCapUsd: number; minRunUsd: number };
  // Lịch lượt tự động (library.scout_auto_schedule + library.scout_time).
  autoSchedule: { schedule: ScoutAutoSchedule; time: string };
}

export type SourceHealthStatus = 'OK' | 'FAILING' | 'UNUSED';
export const SOURCE_HEALTH_NAMES: Record<SourceHealthStatus, string> = {
  OK: 'Đọc được',
  FAILING: 'Đang lỗi',
  UNUSED: 'Chưa dùng',
};

export interface SourceHealthDto {
  status: SourceHealthStatus;
  lastOkAt: string | null;
  lastFailAt: string | null;
  failStreak: number;
  lastError: string | null;
  warning: boolean;
  proposals30d: number;
  // Tỉ lệ được duyệt trong 30 ngày (đã duyệt / (đã duyệt + bị từ chối)); null khi chưa có đề xuất nào được xử lý.
  approvalRate30d: number | null;
}
