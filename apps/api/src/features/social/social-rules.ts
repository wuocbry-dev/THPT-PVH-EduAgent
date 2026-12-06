import {
  SOCIAL_CARD_FIELD_LIMITS,
  SOCIAL_CARD_TEMPLATES,
  SOCIAL_HASHTAG_MAX,
  SOCIAL_MAX_AHEAD_DAYS,
  SOCIAL_MIN_LEAD_MINUTES,
  SOCIAL_TEXT_MAX,
  SOCIAL_ZALO_TITLE_MAX,
  type SocialAiDraftDto,
  type SocialCardFields,
  type SocialCardTemplate,
  type SocialStatus,
} from '@pvh/shared';

// Bước 54 – hàm THUẦN của mạng xã hội (unit test ở social-rules.spec.ts). Áp cho mọi đường (web, AI, kế hoạch).

export type TextResult = { ok: true; text: string } | { ok: false; error: string };

// Ký tự điều khiển (trừ xuống dòng), ký tự vô hình/định dạng (zero-width, bidi…).
const INVISIBLE = /[\p{Cc}\p{Cf}]/gu;
// Liên kết: có giao thức, bắt đầu bằng www., hoặc dạng tên-miền.đuôi(/…).
const LINK = /\b(?:https?:\/\/[^\s<>"']+|www\.[^\s<>"']+|[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:vn|com|net|org|edu|gov|info|me|io|co|xyz|app|link|ly|gl)(?:\/[^\s<>"']*)?)/giu;
const HASHTAG = /(^|\s)#[\p{L}\p{N}_]+/gu;

const hostOf = (url: string): string | null => {
  try {
    return new URL(/^https?:\/\//i.test(url) ? url : `https://${url}`).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return null;
  }
};

export const hashtagsOf = (text: string): string[] => [...text.matchAll(HASHTAG)].map((m) => m[0].trim());

// Chữ một bài: NFC, bỏ ký tự điều khiển/vô hình/bidi, bỏ thẻ HTML, gộp dòng trống; liên kết CHỈ về website của trường;
// nguồn là bài/sự kiện mà chữ chưa có liên kết → tự thêm "Xem chi tiết: <link>" (chỉ khi website là https công khai);
// tự thêm hashtag cố định nếu thiếu; tối đa 5 hashtag; tối đa `max` ký tự (sau khi thêm).
export function normalizeSocialText(
  raw: string,
  opts: { max?: number; webOrigin: string; sourceUrl?: string | null; hashtags?: readonly string[]; webIsPublic: boolean },
): TextResult {
  const max = opts.max ?? SOCIAL_TEXT_MAX;
  let text = raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/<[^>]*>/g, ' ')
    .replace(INVISIBLE, (ch) => (ch === '\n' ? '\n' : ch === '\t' ? ' ' : ''))
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) return { ok: false, error: 'Chưa có nội dung bài' };
  const schoolHost = hostOf(opts.webOrigin);
  const links = [...text.matchAll(LINK)].map((m) => m[0]);
  if (links.some((l) => hostOf(l) !== schoolHost)) return { ok: false, error: 'Chỉ gắn liên kết về website của trường' };
  if (opts.sourceUrl && opts.webIsPublic && links.length === 0) text = `${text}\n\nXem chi tiết: ${opts.sourceUrl}`;
  const present = new Set(hashtagsOf(text).map((h) => h.toLowerCase()));
  const missing = (opts.hashtags ?? []).filter((h) => h && !present.has(h.toLowerCase()));
  if (missing.length > 0) text = `${text}\n\n${missing.join(' ')}`;
  if (hashtagsOf(text).length > SOCIAL_HASHTAG_MAX) return { ok: false, error: `Tối đa ${SOCIAL_HASHTAG_MAX} hashtag` };
  if (Array.from(text).length > max) return { ok: false, error: `Bài quá dài (tối đa ${max} ký tự, kể cả liên kết và hashtag tự thêm)` };
  return { ok: true, text };
}

// Tiêu đề Zalo: một dòng, không HTML, ≤ 150 ký tự.
export function normalizeZaloTitle(raw: string): TextResult {
  const title = raw.normalize('NFC').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').replace(INVISIBLE, '').trim();
  if (!title) return { ok: false, error: 'Chưa có tiêu đề bài Zalo' };
  if (Array.from(title).length > SOCIAL_ZALO_TITLE_MAX) return { ok: false, error: `Tiêu đề Zalo tối đa ${SOCIAL_ZALO_TITLE_MAX} ký tự` };
  return { ok: true, text: title };
}

// Trạng thái chung của bài từ trạng thái từng kênh (như aggregateStatus của công việc).
export function aggregateSocialStatus(targets: readonly SocialStatus[]): SocialStatus {
  if (targets.length === 0) return 'DRAFT';
  const has = (s: SocialStatus) => targets.includes(s);
  if (has('PUBLISHING')) return 'PUBLISHING';
  if (has('SCHEDULED')) return 'SCHEDULED';
  if (has('REMINDED')) return 'REMINDED';
  if (has('DRAFT')) return 'DRAFT';
  if (has('FAILED')) return 'FAILED';
  if (has('PUBLISHED')) return 'PUBLISHED';
  if (has('REMOVED')) return 'REMOVED';
  if (has('SKIPPED')) return 'SKIPPED';
  return 'CANCELLED';
}

// Giờ hẹn: ≥ 5 phút sau hiện tại (trừ "Đăng ngay"), ≤ 30 ngày.
export function publishAtProblem(publishAt: Date, now: Date, immediate = false): string | null {
  const diff = publishAt.getTime() - now.getTime();
  if (!immediate && diff < SOCIAL_MIN_LEAD_MINUTES * 60_000) return `Giờ đăng phải sau hiện tại ít nhất ${SOCIAL_MIN_LEAD_MINUTES} phút (hoặc chọn "Đăng ngay")`;
  if (diff > SOCIAL_MAX_AHEAD_DAYS * 86_400_000) return `Chỉ hẹn trước tối đa ${SOCIAL_MAX_AHEAD_DAYS} ngày`;
  return null;
}

export type PublishDecision = { action: 'publish' } | { action: 'wait' } | { action: 'skip'; reason: string };

// Tới giờ (hoặc quét bù): đăng, chờ (bài web hẹn cùng giờ chưa đăng), hay bỏ qua kèm lý do.
export function publishDecision(input: {
  now: Date;
  publishAt: Date;
  lateMaxMinutes: number;
  enabled: boolean;
  accountActive: boolean | null; // null = kênh tay (Zalo), không cần tài khoản
  source: { kind: 'POST' | 'EVENT' | 'FREE'; exists: boolean; webStatus?: string | null; eventSchoolWide?: boolean };
  dailyCount: number;
  dailyMax: number;
  webWaitMinutes: number;
}): PublishDecision {
  const late = (input.now.getTime() - input.publishAt.getTime()) / 60_000;
  if (!input.enabled) return { action: 'skip', reason: 'Đăng mạng xã hội đang tắt ở trang Cấu hình' };
  if (input.source.kind !== 'FREE' && !input.source.exists) return { action: 'skip', reason: 'Bài hoặc sự kiện nguồn đã bị xoá' };
  if (input.source.kind === 'EVENT' && input.source.eventSchoolWide === false) return { action: 'skip', reason: 'Sự kiện không còn dành cho toàn trường' };
  if (input.source.kind === 'POST' && input.source.webStatus !== 'PUBLISHED') {
    if (input.source.webStatus === 'SCHEDULED' && late < input.webWaitMinutes) return { action: 'wait' };
    return { action: 'skip', reason: input.source.webStatus === 'SCHEDULED' ? 'Bài trên website chưa đăng sau 10 phút chờ' : 'Bài trên website chưa đăng hoặc đã gỡ' };
  }
  if (late > input.lateMaxMinutes) return { action: 'skip', reason: 'Quá giờ đăng (máy chủ không chạy lúc tới giờ)' };
  if (input.accountActive === false) return { action: 'skip', reason: 'Fanpage chưa kết nối hoặc cần kết nối lại' };
  if (input.dailyCount >= input.dailyMax) return { action: 'skip', reason: `Đã đủ ${input.dailyMax} bài trong ngày ở kênh này` };
  return { action: 'publish' };
}

// Liên kết Zalo người dùng dán khi bấm "Đã đăng": chỉ https thuộc zalo.me.
export function isZaloUrl(url: string): boolean {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase();
    return u.protocol === 'https:' && (host === 'zalo.me' || host.endsWith('.zalo.me'));
  } catch {
    return false;
  }
}

// Kết quả JSON của "Viết giúp bằng AI" → dữ liệu điền ô (sai cấu trúc → lỗi tiếng Việt). Không tin chữ AI: cắt độ dài, chỉ
// nhận mẫu trong danh sách đóng, ô chữ đúng giới hạn.
export function parseSocialDraft(reply: string, fallbackTemplate: SocialCardTemplate): SocialAiDraftDto {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Trợ lý AI không trả về bản nháp đúng định dạng, hãy thử lại');
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(reply.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('Trợ lý AI không trả về bản nháp đúng định dạng, hãy thử lại');
  }
  const str = (v: unknown, max: number) => (typeof v === 'string' && v.trim() ? Array.from(v.trim()).slice(0, max).join('') : null);
  const template = (SOCIAL_CARD_TEMPLATES as readonly string[]).includes(String(raw.template)) ? (raw.template as SocialCardTemplate) : fallbackTemplate;
  const card = (raw.card && typeof raw.card === 'object' ? raw.card : {}) as Record<string, unknown>;
  const fields: SocialCardFields = { headline: str(card.headline, SOCIAL_CARD_FIELD_LIMITS.headline) ?? '' };
  for (const key of ['badge', 'subline', 'bigNumber', 'bigLabel', 'source'] as const) {
    const v = str(card[key], SOCIAL_CARD_FIELD_LIMITS[key]);
    if (v) fields[key] = v;
  }
  const draft: SocialAiDraftDto = {
    facebookText: str(raw.facebookText, SOCIAL_TEXT_MAX),
    zaloTitle: str(raw.zaloTitle, SOCIAL_ZALO_TITLE_MAX),
    zaloText: str(raw.zaloText, SOCIAL_TEXT_MAX),
    template,
    cardFields: fields,
  };
  if (!draft.facebookText && !draft.zaloText) throw new Error('Trợ lý AI chưa viết được nội dung, hãy thử lại');
  return draft;
}
