import {
  addIsoDays,
  type BuiltinOccasion,
  customOccasionKey,
  type OccasionOccurrence,
  SOCIAL_CARD_FIELD_LIMITS,
  SOCIAL_CARD_TEMPLATE_INFO,
  SOCIAL_CARD_TEMPLATES,
  SOCIAL_CARD_VARIANTS_MAX,
  SOCIAL_LUNAR_LABEL_MAX,
  SOCIAL_MOTIF_INFO,
  SOCIAL_MOTIFS,
  SOCIAL_OCCASION_LEAD_DAYS,
  SOCIAL_TEXT_MAX,
  SOCIAL_VARIANT_LENGTHS,
  SOCIAL_ZALO_TITLE_MAX,
  type SocialAiMode,
  type SocialCardFields,
  type SocialCardSpec,
  type SocialCardTemplate,
  type SocialMotif,
  type SocialOccasionInfoDto,
  type SocialSuggestionStage,
  type SocialTextVariant,
} from '@pvh/shared';

// Bước 55 – hàm THUẦN của lịch dịp lễ và "Viết giúp bằng AI" nhiều phương án (unit test social-occasion-rules.spec.ts).
// Nguyên tắc: code quyết định, AI chỉ đề xuất. Đặc tả ảnh hỏng bị BỎ và ĐẾM, không âm thầm sửa; ngày dịp chỉ từ occasions.ts.

const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function occasionInfo(o: OccasionOccurrence): SocialOccasionInfoDto {
  return {
    key: o.key,
    occasionKey: o.custom ? null : o.key,
    customId: o.customId,
    name: o.name,
    date: o.date,
    dateLabel: dmy(o.date),
    lunarLabel: o.lunarLabel,
    tone: o.tone,
    motif: o.motif,
  };
}

// Khoá chung của một dịp (dịp có sẵn: khoá; dịp riêng: custom:<id>) – dùng để so khớp bài/nháp với dịp.
export const occasionRefKey = (occasionKey: string | null | undefined, customId: string | bigint | null | undefined): string | null =>
  occasionKey ? occasionKey : customId !== null && customId !== undefined ? customOccasionKey(String(customId)) : null;

// Khoá chung từ dòng bảng occasions (dịp có sẵn có code, dịp riêng thì không).
export const OCCASION_REF = { select: { id: true, code: true } } as const;
export const occasionKeyOf = (o: { id: bigint; code: string | null }): string => o.code ?? customOccasionKey(o.id.toString());

// Dòng occasions của một dịp có sẵn. Dịp tương đối (Giao thừa = hôm trước Tết) lưu theo ngày âm 30 tháng Chạp: tháng thiếu thì
// lunar.ts lấy ngày cuối tháng, vẫn đúng ngày. Ngày hiển thị luôn tính từ VN_OCCASIONS, không từ dòng này.
export const builtinOccasionRow = (o: BuiltinOccasion) => ({
  code: o.key,
  title: o.name,
  calendar: o.calendar === 'solar' ? ('SOLAR' as const) : ('LUNAR' as const),
  month: o.calendar === 'relative' ? 12 : o.month!,
  day: o.calendar === 'relative' ? 30 : o.day!,
  tone: o.tone,
  motif: o.motif,
  enabled: o.defaultOn,
  note: o.note ?? null,
});

// Dịp trang trọng: không emoji. Bỏ ký tự biểu tượng (emoji, ký hiệu hình) khỏi chữ AI trả về (giữ chữ, số, dấu câu tiếng Việt).
const EMOJI_RE = /\p{Extended_Pictographic}|[\u{1F1E6}-\u{1F1FF}]|\u{FE0F}|\u{200D}|\u{20E3}/gu;
export const hasEmoji = (text: string) => new RegExp(EMOJI_RE.source, 'u').test(text);
export const stripEmoji = (text: string) => text.replace(EMOJI_RE, '').replace(/[ \t]{2,}/g, ' ').replace(/ +\n/g, '\n').trim();

// Sửa nhanh "Thêm emoji" bị từ chối với dịp trang trọng.
export const solemnModeProblem = (mode: SocialAiMode, tone: 'celebrate' | 'solemn' | null): string | null =>
  tone === 'solemn' && mode === 'emoji_more' ? 'Dịp trang trọng không dùng emoji' : null;

const clean = (v: unknown, max: number): string | null => {
  if (typeof v !== 'string') return null;
  const t = v.trim();
  if (!t) return null;
  return Array.from(t).length > max ? null : t;
};

// Kiểm từng đặc tả ảnh thẻ AI đề xuất. Đặc tả bị bỏ (và đếm) khi: mẫu/hoạ tiết lạ; dịp trang trọng mà hoạ tiết không dùng được
// cho dịp trang trọng; thiếu tiêu đề hoặc ô chữ vượt giới hạn; ảnh thật không thuộc danh sách được phép; mẫu cần ảnh mà
// không có ảnh. Tối đa SOCIAL_CARD_VARIANTS_MAX đặc tả hợp lệ (phần thừa cũng tính là bị bỏ).
export function validateCardSpecs(
  raw: unknown,
  ctx: { photoIds: ReadonlySet<string>; solemn: boolean; dateLabel?: string | null; lunarLabel?: string | null; occasionName?: string | null },
): { cards: SocialCardSpec[]; dropped: number } {
  const list = Array.isArray(raw) ? raw : [];
  const cards: SocialCardSpec[] = [];
  let dropped = 0;
  for (const item of list) {
    const spec = checkSpec(item, ctx);
    if (!spec || cards.length >= SOCIAL_CARD_VARIANTS_MAX) {
      dropped++;
      continue;
    }
    cards.push(spec);
  }
  return { cards, dropped };
}

function checkSpec(
  item: unknown,
  ctx: { photoIds: ReadonlySet<string>; solemn: boolean; dateLabel?: string | null; lunarLabel?: string | null; occasionName?: string | null },
): SocialCardSpec | null {
  if (!item || typeof item !== 'object') return null;
  const r = item as Record<string, unknown>;
  if (typeof r.template !== 'string' || !(SOCIAL_CARD_TEMPLATES as readonly string[]).includes(r.template)) return null;
  const template = r.template as SocialCardTemplate;
  let motif: SocialMotif | null = null;
  if (r.motif !== undefined && r.motif !== null && r.motif !== '') {
    if (typeof r.motif !== 'string' || !(SOCIAL_MOTIFS as readonly string[]).includes(r.motif)) return null;
    motif = r.motif as SocialMotif;
  }
  if (ctx.solemn && motif && !SOCIAL_MOTIF_INFO[motif].solemn) return null;
  if (ctx.solemn && template === 'celebrate') return null; // mẫu "chúc mừng" không dùng cho dịp trang trọng
  const info = SOCIAL_CARD_TEMPLATE_INFO[template];
  const rawFields = (r.fields && typeof r.fields === 'object' ? r.fields : r) as Record<string, unknown>;
  const headline = clean(rawFields.headline, SOCIAL_CARD_FIELD_LIMITS.headline);
  if (!headline) return null;
  const fields: SocialCardFields = { headline };
  for (const key of info.fields) {
    if (key === 'headline' || key === 'dateLabel' || key === 'lunarLabel') continue;
    const v = rawFields[key];
    if (v === undefined || v === null || v === '') continue;
    const c = clean(v, SOCIAL_CARD_FIELD_LIMITS[key]);
    if (!c) return null; // vượt giới hạn: bỏ đặc tả, không cắt chữ
    fields[key] = c;
  }
  // Ngày, nhãn âm lịch, tên dịp do code điền (AI không tự viết ngày).
  if (info.fields.includes('dateLabel') && ctx.dateLabel) fields.dateLabel = ctx.dateLabel;
  if (info.fields.includes('lunarLabel') && ctx.lunarLabel && Array.from(ctx.lunarLabel).length <= SOCIAL_LUNAR_LABEL_MAX) fields.lunarLabel = ctx.lunarLabel;
  if (info.fields.includes('occasion') && !fields.occasion && ctx.occasionName && Array.from(ctx.occasionName).length <= SOCIAL_CARD_FIELD_LIMITS.occasion) fields.occasion = ctx.occasionName;
  let photoMediaId: string | null = null;
  if (r.photoMediaId !== undefined && r.photoMediaId !== null && r.photoMediaId !== '') {
    if (typeof r.photoMediaId !== 'string' && typeof r.photoMediaId !== 'number') return null;
    const pid = String(r.photoMediaId);
    if (!ctx.photoIds.has(pid)) return null;
    photoMediaId = info.photo === 'none' ? null : pid;
  }
  if (info.photo === 'required' && !photoMediaId) return null;
  return { template, motif, fields, photoMediaId };
}

const parseJson = (reply: string): Record<string, unknown> => {
  const start = reply.indexOf('{');
  const end = reply.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('Trợ lý AI không trả về bản nháp đúng định dạng, hãy thử lại');
  try {
    return JSON.parse(reply.slice(start, end + 1)) as Record<string, unknown>;
  } catch {
    throw new Error('Trợ lý AI không trả về bản nháp đúng định dạng, hãy thử lại');
  }
};

const textOf = (v: unknown, max: number, solemn: boolean): string | null => {
  if (typeof v !== 'string' || !v.trim()) return null;
  const t = Array.from(v.trim()).slice(0, max).join('');
  const out = solemn ? stripEmoji(t) : t;
  return out || null;
};

export interface ParsedVariants {
  variants: SocialTextVariant[];
  template: SocialCardTemplate;
  cardFields: SocialCardFields;
  cards: SocialCardSpec[];
  dropped: number;
}

// JSON của "Viết giúp bằng AI" nhiều phương án. variants: {variants:[{length,facebookText,zaloTitle,zaloText}×3], cards:[…]};
// sửa nhanh: {facebookText, zaloTitle, zaloText}. Chữ cắt theo giới hạn; dịp trang trọng bỏ emoji; ô ảnh thẻ của bản cũ
// (template + cardFields) lấy từ đặc tả hợp lệ đầu tiên để màn hình cũ vẫn dùng được.
export function parseSocialVariants(
  reply: string,
  mode: SocialAiMode,
  opts: { fallbackTemplate: SocialCardTemplate; textMax?: number; photoIds: ReadonlySet<string>; solemn: boolean; dateLabel?: string | null; lunarLabel?: string | null; occasionName?: string | null },
): ParsedVariants {
  const raw = parseJson(reply);
  const max = opts.textMax ?? SOCIAL_TEXT_MAX;
  const one = (r: Record<string, unknown>, length: SocialTextVariant['length']): SocialTextVariant => ({
    length,
    facebookText: textOf(r.facebookText, max, opts.solemn),
    zaloTitle: textOf(r.zaloTitle, SOCIAL_ZALO_TITLE_MAX, opts.solemn),
    zaloText: textOf(r.zaloText, max, opts.solemn),
  });
  let variants: SocialTextVariant[];
  if (mode === 'variants') {
    const list = Array.isArray(raw.variants) ? raw.variants : [raw];
    variants = list
      .filter((x): x is Record<string, unknown> => !!x && typeof x === 'object')
      .slice(0, SOCIAL_VARIANT_LENGTHS.length)
      .map((x, i) => one(x, (SOCIAL_VARIANT_LENGTHS as readonly string[]).includes(String(x.length)) ? (x.length as SocialTextVariant['length']) : SOCIAL_VARIANT_LENGTHS[i]!));
  } else {
    variants = [one(raw, null)];
  }
  variants = variants.filter((v) => v.facebookText || v.zaloText);
  if (!variants.length) throw new Error('Trợ lý AI chưa viết được nội dung, hãy thử lại');
  const { cards, dropped } = mode === 'variants' ? validateCardSpecs(raw.cards, opts) : { cards: [], dropped: 0 };
  // Bản cũ (một ảnh): đặc tả hợp lệ đầu tiên, không có thì ô "card" kiểu bước 54.
  let template = opts.fallbackTemplate;
  let cardFields: SocialCardFields = { headline: '' };
  if (cards[0]) {
    template = cards[0].template;
    cardFields = cards[0].fields;
  } else if (raw.card && typeof raw.card === 'object') {
    const legacy = validateCardSpecs([{ template: raw.template ?? opts.fallbackTemplate, fields: raw.card }], { ...opts, photoIds: new Set() });
    if (legacy.cards[0]) {
      template = legacy.cards[0].template;
      cardFields = legacy.cards[0].fields;
    }
  }
  return { variants, template, cardFields, cards, dropped };
}

// Dịp cần soạn nháp + nhắc hôm nay: đúng hôm nay + 7 (D7) và hôm nay + 1 (D1); dịp đã có bài hẹn/đăng hoặc đã có nháp
// cùng mốc thì bỏ. `occurrences` là các dịp đang bật trong [hôm nay+1, hôm nay+7].
export function reminderTargets(
  today: string,
  occurrences: readonly OccasionOccurrence[],
  done: { hasPost: (key: string, date: string) => boolean; hasSuggestion: (key: string, date: string, stage: SocialSuggestionStage) => boolean },
): { occurrence: OccasionOccurrence; stage: SocialSuggestionStage }[] {
  const [d7, d1] = SOCIAL_OCCASION_LEAD_DAYS.map((n) => addIsoDays(today, n)) as [string, string];
  const out: { occurrence: OccasionOccurrence; stage: SocialSuggestionStage }[] = [];
  for (const o of occurrences) {
    const stage: SocialSuggestionStage | null = o.date === d7 ? 'D7' : o.date === d1 ? 'D1' : null;
    if (!stage || !o.enabled) continue;
    if (done.hasPost(o.key, o.date) || done.hasSuggestion(o.key, o.date, stage)) continue;
    out.push({ occurrence: o, stage });
  }
  // D1 trước (gần ngày hơn) khi phải dừng vì trần nháp/ngày.
  return out.sort((a, b) => (a.stage === b.stage ? a.occurrence.date.localeCompare(b.occurrence.date) : a.stage === 'D1' ? -1 : 1));
}

// Giờ gợi ý đăng bài dịp: 07:00 giờ Việt Nam ngày của dịp (ISO có múi giờ +07:00). Không đăng trước ngày dịp.
export const occasionPublishAt = (date: string) => `${date}T07:00:00+07:00`;
