import type { Prisma } from '../../generated/prisma/client.js';

// Email của người dùng nằm ở bảng user_emails (một dòng LOGIN, một dòng NOTIFY). Mọi chỗ đọc/tìm/ghi đi qua các hàm này.

export const USER_EMAILS = {
  select: { purpose: true, address: true, verifiedAt: true, loginEnabled: true, pausedAt: true, failCount: true },
} satisfies Prisma.User$emailsArgs;

type EmailRow = Prisma.UserEmailGetPayload<typeof USER_EMAILS>;

export interface EmailFields {
  email: string | null; // email đăng nhập do trường cấp
  emailVerifiedAt: Date | null;
  notifyEmail: string | null; // email nhận thông báo riêng
  notifyEmailVerifiedAt: Date | null;
  notifyLogin: boolean;
  emailPausedAt: Date | null; // địa chỉ đang nhận thông báo bị tạm ngừng
  emailFailCount: number;
}

// Địa chỉ đang nhận thông báo: email riêng đã xác minh, không thì email đăng nhập.
const activeRow = (rows: EmailRow[]) => rows.find((r) => r.purpose === 'NOTIFY' && r.verifiedAt) ?? rows.find((r) => r.purpose === 'LOGIN');

export function emailFields(user: { emails: EmailRow[] }): EmailFields {
  const login = user.emails.find((r) => r.purpose === 'LOGIN');
  const notify = user.emails.find((r) => r.purpose === 'NOTIFY');
  const active = activeRow(user.emails);
  return {
    email: login?.address ?? null,
    emailVerifiedAt: login?.verifiedAt ?? null,
    notifyEmail: notify?.address ?? null,
    notifyEmailVerifiedAt: notify?.verifiedAt ?? null,
    notifyLogin: notify?.loginEnabled ?? false,
    emailPausedAt: active?.pausedAt ?? null,
    emailFailCount: active?.failCount ?? 0,
  };
}

export const loginEmail = (user: { emails: { purpose: string; address: string }[] }): string | null =>
  user.emails.find((r) => r.purpose === 'LOGIN')?.address ?? null;

// Điều kiện `emails: hasLogin(...)`: tài khoản có email đăng nhập như vậy.
export const hasLogin = (address: string | Prisma.StringFilter<'UserEmail'>): Prisma.UserEmailListRelationFilter => ({
  some: { purpose: 'LOGIN', address },
});

// Điều kiện `emails: usedToLogin(...)`: địa chỉ đang đăng nhập được vào tài khoản (email trường cấp, hoặc email riêng đã bật).
export const usedToLogin = (address: string | Prisma.StringFilter<'UserEmail'>): Prisma.UserEmailListRelationFilter => ({
  some: { address, OR: [{ purpose: 'LOGIN' }, { loginEnabled: true }] },
});

// Dữ liệu `emails: newLogin(...)` khi tạo tài khoản; học sinh có thể không có email.
export const newLogin = (address: string | null | undefined): Prisma.UserEmailCreateNestedManyWithoutUserInput | undefined =>
  address ? { create: { purpose: 'LOGIN', address } } : undefined;

// Gắn các trường email phẳng vào bản ghi người dùng đã đọc kèm `emails: USER_EMAILS`.
export const withEmails = <T extends { emails: EmailRow[] }>(user: T): T & EmailFields => ({ ...user, ...emailFields(user) });
