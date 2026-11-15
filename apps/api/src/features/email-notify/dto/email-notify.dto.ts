import { EMAIL_CATEGORY_KEYS, QUIET_TIME_RE } from '@pvh/shared';
import { z } from 'zod';

export const notifyEmailSchema = z.object({
  email: z.email('Email không hợp lệ').trim().toLowerCase().max(150, 'Email tối đa 150 ký tự'),
});
export type NotifyEmailInput = z.infer<typeof notifyEmailSchema>;

const hhmm = z.string().regex(QUIET_TIME_RE, 'Giờ dạng HH:mm');

export const preferencesSchema = z
  .object({
    categories: z.array(z.object({ category: z.enum(EMAIL_CATEGORY_KEYS), emailEnabled: z.boolean() })).max(EMAIL_CATEGORY_KEYS.length).optional(),
    alsoRegular: z.boolean().optional(),
    // Giờ yên lặng riêng: cả hai hoặc không (null = theo cấu hình chung của trường).
    quietStart: hhmm.nullable().optional(),
    quietEnd: hhmm.nullable().optional(),
  })
  .refine((v) => (v.quietStart === undefined) === (v.quietEnd === undefined) && (v.quietStart === null) === (v.quietEnd === null), {
    message: 'Nhập đủ giờ bắt đầu và kết thúc (hoặc bỏ cả hai)',
    path: ['quietEnd'],
  });
export type PreferencesInput = z.infer<typeof preferencesSchema>;

// Token trong link email: chuỗi mờ base64url.
export const tokenSchema = z.object({ token: z.string().min(20).max(200).regex(/^[A-Za-z0-9_-]+$/, 'Link không hợp lệ') });
export type TokenInput = z.infer<typeof tokenSchema>;
