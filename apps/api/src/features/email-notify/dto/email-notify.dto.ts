import { EMAIL_CATEGORY_KEYS, QUIET_TIME_RE } from '@pvh/shared';
import { z } from 'zod';

// Đặt/đổi/xoá email nhận thông báo phải nhập lại mật khẩu hiện tại (email này nhận được link quên mật khẩu).
const currentPassword = z.string({ message: 'Nhập mật khẩu hiện tại' }).min(1, 'Nhập mật khẩu hiện tại').max(200);

export const notifyEmailSchema = z.object({
  email: z.email('Email không hợp lệ').trim().toLowerCase().max(150, 'Email tối đa 150 ký tự'),
  password: currentPassword,
});
export type NotifyEmailInput = z.infer<typeof notifyEmailSchema>;

export const removeNotifyEmailSchema = z.object({ password: currentPassword });
export type RemoveNotifyEmailInput = z.infer<typeof removeNotifyEmailSchema>;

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

// Bổ sung bước 43: bật/tắt dùng email cá nhân đã xác minh để đăng nhập (chủ tài khoản nhập lại mật khẩu; quản trị thì không).
export const notifyLoginSchema = z.object({ enabled: z.boolean(), password: currentPassword });
export type NotifyLoginInput = z.infer<typeof notifyLoginSchema>;
export const adminNotifyLoginSchema = z.object({ enabled: z.boolean() });
export type AdminNotifyLoginInput = z.infer<typeof adminNotifyLoginSchema>;

// Token trong link email: chuỗi mờ base64url.
export const tokenSchema = z.object({ token: z.string().min(20).max(200).regex(/^[A-Za-z0-9_-]+$/, 'Link không hợp lệ') });
export type TokenInput = z.infer<typeof tokenSchema>;
