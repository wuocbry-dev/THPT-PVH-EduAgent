import {
  OCCASION_TONES,
  SCHOOL_PROFILE_LIMITS,
  SOCIAL_CARD_VARIANTS_MAX,
  SOCIAL_MOTIF_INFO,
  SOCIAL_MOTIFS,
  SOCIAL_OCCASION_NOTE_MAX,
  SOCIAL_OCCASION_TITLE_MAX,
} from '@pvh/shared';
import { z } from 'zod';
import { cardSchema } from './social.dto.js';

// Bước 55 – lịch nội dung, dịp riêng, hồ sơ trường, chuẩn bị bài, xem trước nhiều ảnh. Kiểm trong service SAU assertPermission.

const id = z.string().regex(/^[1-9][0-9]{0,18}$/, 'Mã không hợp lệ');
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Ngày dạng YYYY-MM-DD').refine((v) => !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v), 'Ngày không hợp lệ');
const flag = z.preprocess((v) => (v === 'true' || v === '1' ? true : v === 'false' || v === '0' || v === undefined ? false : v), z.boolean());

export const calendarQuerySchema = z.object({ from: isoDate, to: isoDate, all: flag.default(false) });

// Một lần xảy ra của một dịp: đúng một trong occasionKey (dịp có sẵn) / customId (dịp riêng) + ngày.
export const occasionRefSchema = z
  .object({
    occasionKey: z.string().trim().min(1).max(40).nullish(),
    customId: id.nullish(),
    occursOn: isoDate,
  })
  .refine((v) => !!v.occasionKey !== !!v.customId, 'Chọn đúng một dịp (dịp có sẵn hoặc dịp riêng của trường)');

const daysIn = (month: number) => (month === 2 ? 29 : [4, 6, 9, 11].includes(month) ? 30 : 31);

const customBase = z.object({
  title: z.string().trim().min(1, 'Chưa nhập tên dịp').max(SOCIAL_OCCASION_TITLE_MAX, `Tên dịp tối đa ${SOCIAL_OCCASION_TITLE_MAX} ký tự`),
  calendar: z.enum(['SOLAR', 'LUNAR']),
  month: z.coerce.number().int().min(1, 'Tháng 1–12').max(12, 'Tháng 1–12'),
  day: z.coerce.number().int().min(1, 'Ngày không hợp lệ').max(31, 'Ngày không hợp lệ'),
  year: z.coerce.number().int().min(1901, 'Năm 1901–2099').max(2099, 'Năm 1901–2099').nullish(),
  tone: z.enum(OCCASION_TONES).default('celebrate'),
  motif: z.enum(SOCIAL_MOTIFS).default('generic'),
  note: z.string().trim().max(SOCIAL_OCCASION_NOTE_MAX, `Ghi chú tối đa ${SOCIAL_OCCASION_NOTE_MAX} ký tự`).nullish(),
  enabled: z.boolean().default(true),
});

export const customOccasionSchema = customBase.superRefine((v, ctx) => {
  const max = v.calendar === 'LUNAR' ? 30 : daysIn(v.month);
  if (v.day > max) ctx.addIssue({ code: 'custom', path: ['day'], message: v.calendar === 'LUNAR' ? 'Ngày âm lịch 1–30' : `Tháng ${v.month} có tối đa ${max} ngày` });
  if (v.tone === 'solemn' && !SOCIAL_MOTIF_INFO[v.motif].solemn) ctx.addIssue({ code: 'custom', path: ['motif'], message: 'Dịp trang trọng chỉ dùng hoạ tiết trang nhã' });
});
export type CustomOccasionBody = z.infer<typeof customOccasionSchema>;
export const updateCustomOccasionSchema = customBase.partial();

export const toggleBuiltinSchema = z.object({ enabled: z.boolean() });

export const schoolProfileSchema = z.object({
  foundedYear: z.coerce.number().int().min(1800, 'Năm thành lập không hợp lệ').max(2100, 'Năm thành lập không hợp lệ').nullish(),
  motto: z.string().max(SCHOOL_PROFILE_LIMITS.motto, `Khẩu hiệu tối đa ${SCHOOL_PROFILE_LIMITS.motto} ký tự`).nullish(),
  traditions: z.string().max(SCHOOL_PROFILE_LIMITS.traditions, `Truyền thống tối đa ${SCHOOL_PROFILE_LIMITS.traditions} ký tự`).nullish(),
  achievements: z.string().max(SCHOOL_PROFILE_LIMITS.achievements, `Thành tích tối đa ${SCHOOL_PROFILE_LIMITS.achievements} ký tự`).nullish(),
  voice: z.string().max(SCHOOL_PROFILE_LIMITS.voice, `Giọng văn tối đa ${SCHOOL_PROFILE_LIMITS.voice} ký tự`).nullish(),
});

// "Chuẩn bị bài": dùng nháp READY (theo suggestionId hoặc nháp sẵn có của dịp) hoặc gọi AI ngay; tạo bài nháp của người bấm.
export const prepareSchema = z
  .object({
    occasionKey: z.string().trim().min(1).max(40).nullish(),
    customId: id.nullish(),
    occursOn: isoDate,
    suggestionId: id.nullish(),
    channels: z
      .array(z.enum(['FACEBOOK', 'ZALO']))
      .min(1)
      .max(2)
      .refine((v) => new Set(v).size === v.length, 'Kênh bị trùng')
      .default(['FACEBOOK', 'ZALO']),
  })
  .refine((v) => !!v.occasionKey !== !!v.customId, 'Chọn đúng một dịp (dịp có sẵn hoặc dịp riêng của trường)');

// Xem trước nhiều ảnh thẻ: tối đa 3 đặc tả (như POST /social/cards), không lưu kho.
export const cardVariantsSchema = z.object({
  cards: z.array(cardSchema).min(1, 'Chưa có phương án ảnh').max(SOCIAL_CARD_VARIANTS_MAX, `Tối đa ${SOCIAL_CARD_VARIANTS_MAX} phương án ảnh`),
});
