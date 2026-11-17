import { PORTAL_INFO, primaryPortal, ROLE_NAMES, ROLES, type Role } from '@pvh/shared';

// Hàm thuần (unit test ở telegram-identity.spec.ts): cho người dùng nhận ra chat Telegram đang liên kết tài khoản nào.
// Tên/ảnh của bot là chung cho mọi người (Telegram không cho đổi theo từng chat), nên bot ghim một tin "👤 Họ tên – Vai trò"
// ở đầu chat. Tin ghim chỉ có họ tên và vai trò: không email, mã đăng nhập hay số điện thoại (máy có thể bị người khác cầm).

export interface IdentityUser {
  fullName: string;
  roles: readonly Role[];
}

// Dấu nhận ra tin ghim của bot (để sửa lại tin cũ thay vì ghim thêm tin mới).
export const IDENTITY_MARK = '👤 ';

// Tên vai trò theo thứ tự cố định (Quản trị → … → Học sinh); một người nhiều vai trò thì nối bằng dấu phẩy.
export function roleLabel(roles: readonly Role[]): string {
  const names = ROLES.filter((r) => roles.includes(r)).map((r) => ROLE_NAMES[r]);
  return names.length ? names.join(', ') : 'Chưa có vai trò';
}

// Dòng đầu là thứ Telegram hiện trên thanh tin ghim, nên họ tên và vai trò phải nằm ngay dòng đầu.
export function identityText(user: IdentityUser): string {
  return [
    `${IDENTITY_MARK}${user.fullName} – ${roleLabel(user.roles)}`,
    'Tài khoản đang liên kết với chat này. Gửi /toi để xem chi tiết, /unlink để huỷ liên kết.',
  ].join('\n');
}

export const isIdentityText = (text: string | undefined): boolean => !!text?.startsWith(IDENTITY_MARK);

// Lời chào có vai trò: "Nguyễn Văn A (Ban giám hiệu)".
export const nameWithRole = (user: IdentityUser): string => `${user.fullName} (${roleLabel(user.roles)})`;

// Lệnh /toi: họ tên, vai trò, cổng trên web của người đang liên kết.
export function whoamiText(user: IdentityUser, webOrigin: string): string {
  const portal = primaryPortal(user.roles);
  const info = portal ? PORTAL_INFO[portal] : null;
  return [
    `${IDENTITY_MARK}Tài khoản đang liên kết với chat này`,
    `Họ tên: ${user.fullName}`,
    `Vai trò: ${roleLabel(user.roles)}`,
    ...(info ? [`Cổng trên web: ${info.name} – ${webOrigin.replace(/\/+$/, '')}${info.path}`] : []),
    '',
    'Không phải tài khoản của bạn? Gửi /unlink để huỷ liên kết chat này.',
  ].join('\n');
}
