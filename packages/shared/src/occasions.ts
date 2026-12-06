// Bước 55 – dịp lễ cho lịch nội dung mạng xã hội. Ngày của MỌI dịp do code tính (dương lịch, âm lịch qua lunar.ts, hoặc
// tương đối với dịp khác); AI không bao giờ tự đoán ngày. Hàm thuần: "hôm nay" do bên gọi truyền vào (API: vnDateOf, web:
// vnToday). Ngày thay đổi theo năm do cơ quan khác quyết (kỳ thi tốt nghiệp THPT, lịch thi của Sở…) KHÔNG có ở đây: trường
// tự thêm dịp riêng (bảng social_occasions).
//
// Nguồn đối chiếu tên và ngày (ghi chi tiết ở docs/TIEN-DO.md, bước 55): Bộ luật Lao động 2019 Điều 112 (ngày nghỉ lễ, tết);
// Nghị định 145/2013/NĐ-CP Điều 4 (các ngày lễ lớn: Tết Nguyên đán, 3/2, Giỗ Tổ 10/3 âm lịch, 30/4, 7/5, 19/5, 19/8 và 2/9);
// Quyết định 167-HĐBT ngày 28/9/1982 (Ngày Nhà giáo Việt Nam 20/11); các ngày truyền thống 9/1, 26/3, 27/7, 20/10, 22/12.
import { lunarLabel, lunarToSolar, solarToLunar } from './lunar.js';

export const OCCASION_CATEGORIES = ['national', 'education', 'youth', 'culture', 'remembrance'] as const;
export type OccasionCategory = (typeof OCCASION_CATEGORIES)[number];
export const OCCASION_CATEGORY_NAMES: Record<OccasionCategory, string> = {
  national: 'Lễ quốc gia',
  education: 'Ngành giáo dục',
  youth: 'Thanh thiếu niên',
  culture: 'Văn hoá, truyền thống',
  remembrance: 'Tưởng niệm',
};

// celebrate: vui, chúc mừng. solemn: trang trọng – không emoji, không "chúc mừng", chỉ biến thể ảnh trang nhã.
export const OCCASION_TONES = ['celebrate', 'solemn'] as const;
export type OccasionTone = (typeof OCCASION_TONES)[number];
export const OCCASION_TONE_NAMES: Record<OccasionTone, string> = { celebrate: 'Vui, chúc mừng', solemn: 'Trang trọng' };

// Hoạ tiết vẽ sẵn cho ảnh thẻ (danh sách đóng; vẽ ở apps/api/src/features/social/cards/card-motifs.ts).
export const SOCIAL_MOTIFS = [
  'tet',
  'lantern',
  'teacher',
  'flag',
  'bronze_drum',
  'school_drum',
  'ao_dai',
  'youth',
  'children',
  'remembrance',
  'graduation',
  'book',
  'generic',
] as const;
export type SocialMotif = (typeof SOCIAL_MOTIFS)[number];

export interface SocialMotifInfo {
  name: string;
  description: string;
  solemn: boolean; // dùng được cho dịp trang trọng
}

export const SOCIAL_MOTIF_INFO: Record<SocialMotif, SocialMotifInfo> = {
  tet: { name: 'Tết', description: 'Cành mai vàng, cành đào hồng, câu đối đỏ (không chữ)', solemn: false },
  lantern: { name: 'Đèn lồng, trăng rằm', description: 'Trăng tròn, đèn ông sao và đèn lồng', solemn: false },
  teacher: { name: 'Nhà giáo', description: 'Bó hoa, quyển sách mở và viên phấn', solemn: false },
  flag: { name: 'Quốc kỳ', description: 'Cờ đỏ sao vàng đúng tỉ lệ và màu chuẩn, không đè chữ', solemn: true },
  bronze_drum: { name: 'Trống đồng', description: 'Mặt trống đồng: ngôi sao giữa và các vòng hoa văn', solemn: true },
  school_drum: { name: 'Trống trường', description: 'Trống trường, dùi trống và cờ dây', solemn: false },
  ao_dai: { name: 'Áo dài, hoa', description: 'Tà áo dài và hoa sen/hoa hồng', solemn: false },
  youth: { name: 'Thanh niên', description: 'Huy hiệu tròn, ngôi sao và dải lụa', solemn: false },
  children: { name: 'Thiếu nhi', description: 'Bóng bay, ngôi sao, cánh diều', solemn: false },
  remembrance: { name: 'Tưởng niệm', description: 'Nhành hoa, ngọn nến, gam màu trầm', solemn: true },
  graduation: { name: 'Tốt nghiệp', description: 'Mũ tốt nghiệp và cuộn bằng', solemn: false },
  book: { name: 'Sách, học tập', description: 'Chồng sách, bút', solemn: true },
  generic: { name: 'Chung', description: 'Hoa văn hình học nhẹ theo màu của trường', solemn: true },
};

export interface BuiltinOccasion {
  key: string; // ổn định, lưu trong CSDL
  name: string;
  calendar: 'solar' | 'lunar' | 'relative';
  month?: number;
  day?: number;
  relativeTo?: string; // calendar = relative
  offsetDays?: number;
  category: OccasionCategory;
  tone: OccasionTone;
  motif: SocialMotif;
  defaultOn: boolean; // trường hay đăng bài dịp này
  note?: string;
}

// Danh sách đóng. Thêm dịp: thêm ở đây (key mới, không đổi key cũ), unit test occasions.spec.ts kiểm hợp lệ.
export const VN_OCCASIONS: readonly BuiltinOccasion[] = [
  { key: 'new_year', name: 'Tết Dương lịch', calendar: 'solar', month: 1, day: 1, category: 'national', tone: 'celebrate', motif: 'generic', defaultOn: true },
  { key: 'student_day', name: 'Ngày truyền thống học sinh, sinh viên Việt Nam', calendar: 'solar', month: 1, day: 9, category: 'youth', tone: 'celebrate', motif: 'youth', defaultOn: true },
  { key: 'lunar_new_year_eve', name: 'Giao thừa', calendar: 'relative', relativeTo: 'lunar_new_year', offsetDays: -1, category: 'culture', tone: 'celebrate', motif: 'tet', defaultOn: false, note: 'Ngày cuối cùng của năm âm lịch (29 hoặc 30 tháng Chạp)' },
  { key: 'lunar_new_year', name: 'Tết Nguyên đán', calendar: 'lunar', month: 1, day: 1, category: 'culture', tone: 'celebrate', motif: 'tet', defaultOn: true },
  { key: 'lantern_festival', name: 'Rằm tháng Giêng (Tết Nguyên tiêu)', calendar: 'lunar', month: 1, day: 15, category: 'culture', tone: 'celebrate', motif: 'lantern', defaultOn: false },
  { key: 'party_founding', name: 'Ngày thành lập Đảng Cộng sản Việt Nam', calendar: 'solar', month: 2, day: 3, category: 'national', tone: 'celebrate', motif: 'flag', defaultOn: true },
  { key: 'womens_day', name: 'Ngày Quốc tế Phụ nữ', calendar: 'solar', month: 3, day: 8, category: 'culture', tone: 'celebrate', motif: 'ao_dai', defaultOn: true },
  { key: 'youth_union_day', name: 'Ngày thành lập Đoàn TNCS Hồ Chí Minh', calendar: 'solar', month: 3, day: 26, category: 'youth', tone: 'celebrate', motif: 'youth', defaultOn: true },
  { key: 'hung_kings', name: 'Giỗ Tổ Hùng Vương', calendar: 'lunar', month: 3, day: 10, category: 'national', tone: 'solemn', motif: 'bronze_drum', defaultOn: true },
  { key: 'reunification_day', name: 'Ngày Giải phóng miền Nam, thống nhất đất nước', calendar: 'solar', month: 4, day: 30, category: 'national', tone: 'celebrate', motif: 'flag', defaultOn: true },
  { key: 'labour_day', name: 'Ngày Quốc tế Lao động', calendar: 'solar', month: 5, day: 1, category: 'national', tone: 'celebrate', motif: 'generic', defaultOn: false },
  { key: 'dien_bien_phu', name: 'Ngày Chiến thắng Điện Biên Phủ', calendar: 'solar', month: 5, day: 7, category: 'national', tone: 'celebrate', motif: 'flag', defaultOn: false },
  { key: 'ho_chi_minh_birthday', name: 'Ngày sinh Chủ tịch Hồ Chí Minh', calendar: 'solar', month: 5, day: 19, category: 'national', tone: 'solemn', motif: 'flag', defaultOn: true },
  { key: 'childrens_day', name: 'Ngày Quốc tế Thiếu nhi', calendar: 'solar', month: 6, day: 1, category: 'youth', tone: 'celebrate', motif: 'children', defaultOn: false },
  { key: 'war_invalids_martyrs', name: 'Ngày Thương binh – Liệt sĩ', calendar: 'solar', month: 7, day: 27, category: 'remembrance', tone: 'solemn', motif: 'remembrance', defaultOn: true },
  { key: 'august_revolution', name: 'Ngày Cách mạng Tháng Tám', calendar: 'solar', month: 8, day: 19, category: 'national', tone: 'celebrate', motif: 'flag', defaultOn: false },
  { key: 'national_day', name: 'Quốc khánh nước Cộng hoà xã hội chủ nghĩa Việt Nam', calendar: 'solar', month: 9, day: 2, category: 'national', tone: 'celebrate', motif: 'flag', defaultOn: true },
  { key: 'school_opening', name: 'Lễ khai giảng năm học mới', calendar: 'solar', month: 9, day: 5, category: 'education', tone: 'celebrate', motif: 'school_drum', defaultOn: true, note: 'Theo thông lệ (5/9). Năm nào trường khai giảng ngày khác: tắt dịp này và thêm dịp riêng một lần.' },
  { key: 'mid_autumn', name: 'Tết Trung thu', calendar: 'lunar', month: 8, day: 15, category: 'culture', tone: 'celebrate', motif: 'lantern', defaultOn: true },
  { key: 'vietnam_womens_day', name: 'Ngày Phụ nữ Việt Nam', calendar: 'solar', month: 10, day: 20, category: 'culture', tone: 'celebrate', motif: 'ao_dai', defaultOn: true },
  { key: 'teachers_day', name: 'Ngày Nhà giáo Việt Nam', calendar: 'solar', month: 11, day: 20, category: 'education', tone: 'celebrate', motif: 'teacher', defaultOn: true },
  { key: 'army_day', name: 'Ngày thành lập Quân đội nhân dân Việt Nam', calendar: 'solar', month: 12, day: 22, category: 'national', tone: 'celebrate', motif: 'flag', defaultOn: true },
];

export const VN_OCCASION_KEYS = VN_OCCASIONS.map((o) => o.key);
const BY_KEY = new Map(VN_OCCASIONS.map((o) => [o.key, o]));
export const builtinOccasion = (key: string): BuiltinOccasion | undefined => BY_KEY.get(key);

// Dịp riêng của trường (bảng social_occasions). `year` rỗng = lặp hằng năm; có = một lần (năm dương lịch với SOLAR, năm âm
// lịch – năm có mùng 1 Tết – với LUNAR).
export interface CustomOccasionInput {
  id: string;
  title: string;
  calendar: 'SOLAR' | 'LUNAR';
  month: number;
  day: number;
  year: number | null;
  tone: OccasionTone;
  motif: SocialMotif;
  enabled: boolean;
  note?: string | null;
}

export interface OccasionOccurrence {
  key: string; // khoá dịp có sẵn, hoặc `custom:<id>`
  customId: string | null;
  name: string;
  date: string; // YYYY-MM-DD (dương lịch)
  calendar: 'solar' | 'lunar' | 'relative';
  lunarLabel: string | null; // "10/3 âm lịch" với dịp âm lịch / tương đối
  category: OccasionCategory | null; // null với dịp riêng
  tone: OccasionTone;
  motif: SocialMotif;
  enabled: boolean;
  custom: boolean;
  note: string | null;
}

export const customOccasionKey = (id: string) => `custom:${id}`;

export interface OccasionFilter {
  // Bật/tắt của dịp có sẵn (bảng social_occasion_settings); không có thì theo defaultOn.
  overrides?: Readonly<Record<string, boolean>>;
  includeDisabled?: boolean; // mặc định false: chỉ dịp đang bật
}

export const isBuiltinEnabled = (o: BuiltinOccasion, overrides?: Readonly<Record<string, boolean>>) => overrides?.[o.key] ?? o.defaultOn;

// ── Ngày ISO (UTC thuần, không giờ máy) ──
const pad = (n: number) => String(n).padStart(2, '0');
export const isoOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const parseIso = (iso: string) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!m) throw new RangeError(`Ngày không hợp lệ: ${iso}`);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
};
export function addIsoDays(iso: string, days: number): string {
  const { y, m, d } = parseIso(iso);
  const t = new Date(Date.UTC(y, m - 1, d + days));
  return isoOf(t.getUTCFullYear(), t.getUTCMonth() + 1, t.getUTCDate());
}
export function isoDaysBetween(from: string, to: string): number {
  const a = parseIso(from);
  const b = parseIso(to);
  return Math.round((Date.UTC(b.y, b.m - 1, b.d) - Date.UTC(a.y, a.m - 1, a.d)) / 86_400_000);
}
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();
// Ngày dương lịch của một năm; 29/2 ở năm không nhuận → 28/2 (ngày cuối tháng).
const solarIso = (y: number, m: number, d: number) => isoOf(y, m, Math.min(d, daysInMonth(y, m)));
const lunarIso = (lunarYear: number, m: number, d: number) => {
  const s = lunarToSolar(lunarYear, m, d);
  return isoOf(s.year, s.month, s.day);
};
const lunarLabelOf = (iso: string) => {
  const { y, m, d } = parseIso(iso);
  return lunarLabel(solarToLunar(y, m, d));
};

// Các dịp (có sẵn + riêng) rơi trong [from, to] (cả hai đầu, YYYY-MM-DD), sắp theo ngày rồi tên.
export function occasionsBetween(from: string, to: string, custom: readonly CustomOccasionInput[] = [], filter: OccasionFilter = {}): OccasionOccurrence[] {
  if (from > to) return [];
  const fromY = parseIso(from).y;
  const toY = parseIso(to).y;
  const inRange = (iso: string) => iso >= from && iso <= to;
  const out: OccasionOccurrence[] = [];
  // Năm âm lịch L kéo dài từ cuối tháng 1/giữa tháng 2 năm L tới năm L+1 → xét từ năm trước để không sót tháng Chạp.
  const years: number[] = [];
  for (let y = fromY - 1; y <= toY; y++) years.push(y);

  const dateOfBuiltin = (o: BuiltinOccasion, year: number): string => {
    if (o.calendar === 'solar') return solarIso(year, o.month!, o.day!);
    if (o.calendar === 'lunar') return lunarIso(year, o.month!, o.day!);
    const base = BY_KEY.get(o.relativeTo!)!;
    return addIsoDays(dateOfBuiltin(base, year), o.offsetDays ?? 0);
  };

  for (const o of VN_OCCASIONS) {
    const enabled = isBuiltinEnabled(o, filter.overrides);
    if (!enabled && !filter.includeDisabled) continue;
    for (const year of years) {
      const date = dateOfBuiltin(o, year);
      if (!inRange(date)) continue;
      out.push({
        key: o.key,
        customId: null,
        name: o.name,
        date,
        calendar: o.calendar,
        lunarLabel: o.calendar === 'solar' ? null : lunarLabelOf(date),
        category: o.category,
        tone: o.tone,
        motif: o.motif,
        enabled,
        custom: false,
        note: o.note ?? null,
      });
    }
  }

  for (const c of custom) {
    if (!c.enabled && !filter.includeDisabled) continue;
    for (const year of years) {
      if (c.year !== null && c.year !== year) continue;
      const date = c.calendar === 'SOLAR' ? solarIso(year, c.month, c.day) : lunarIso(year, c.month, c.day);
      if (!inRange(date)) continue;
      out.push({
        key: customOccasionKey(c.id),
        customId: c.id,
        name: c.title,
        date,
        calendar: c.calendar === 'SOLAR' ? 'solar' : 'lunar',
        lunarLabel: c.calendar === 'LUNAR' ? lunarLabelOf(date) : null,
        category: null,
        tone: c.tone,
        motif: c.motif,
        enabled: c.enabled,
        custom: true,
        note: c.note ?? null,
      });
    }
  }
  return out.sort((a, b) => (a.date === b.date ? a.name.localeCompare(b.name, 'vi') : a.date < b.date ? -1 : 1));
}

// Lần xảy ra kế tiếp (từ hôm nay, tính cả hôm nay) của một dịp có sẵn hoặc dịp riêng; null nếu không còn (dịp một lần đã qua).
export function nextOccurrence(occasion: BuiltinOccasion | CustomOccasionInput, today: string): OccasionOccurrence | null {
  const isCustom = 'title' in occasion;
  const custom = isCustom ? [{ ...occasion, enabled: true }] : [];
  const list = occasionsBetween(today, addIsoDays(today, 400), custom, { includeDisabled: true });
  const key = isCustom ? customOccasionKey(occasion.id) : occasion.key;
  return list.find((o) => o.key === key) ?? null;
}

// Năm âm lịch chứa một ngày dương (để hiện "năm nay rơi vào …" khi nhập dịp âm lịch).
export function lunarYearOf(iso: string): number {
  const { y, m, d } = parseIso(iso);
  return solarToLunar(y, m, d).year;
}

// Dương lịch của một dịp âm lịch theo năm âm lịch (cho dòng "năm nay rơi vào …" ở trình duyệt).
export function lunarOccasionDate(lunarYear: number, month: number, day: number): string {
  return lunarIso(lunarYear, month, day);
}
