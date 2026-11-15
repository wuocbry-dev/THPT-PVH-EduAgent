import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { isEmailCategory, type EmailCategory } from '@pvh/shared';

// Bước 43 – token trong link email là CHUỖI MỜ (opaque): không chứa địa chỉ email hay id dạng đọc được.
// - Xác minh: 32 byte ngẫu nhiên; CSDL chỉ lưu SHA-256 của token (như mã kích hoạt) và HMAC của địa chỉ lúc gửi link.
// - Huỷ nhận một chạm: (người dùng, loại tin) mã hoá AES-256-GCM bằng khoá dẫn xuất từ bí mật máy chủ; không hết hạn, đổi
//   khoá thì mọi link cũ vô hiệu. Sai/hỏng → null.

export const newOpaqueToken = (): string => randomBytes(32).toString('base64url');
export const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

// HMAC (không phải SHA thuần) để bảng email_tokens không dò ngược được địa chỉ bằng từ điển email.
export const addressHash = (secret: string, address: string): string =>
  createHmac('sha256', `email-address:${secret}`).update(address.trim().toLowerCase()).digest('hex');

const unsubscribeKey = (secret: string): Buffer => Buffer.from(hkdfSync('sha256', secret, 'pvh-email', 'unsubscribe-v1', 32));

export function unsubscribeToken(secret: string, userId: string | bigint, category: EmailCategory): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', unsubscribeKey(secret), iv);
  const body = Buffer.concat([cipher.update(JSON.stringify([String(userId), category]), 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64url');
}

export function readUnsubscribeToken(secret: string, token: string): { userId: string; category: EmailCategory } | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29 || raw.length > 200) return null;
    const decipher = createDecipheriv('aes-256-gcm', unsubscribeKey(secret), raw.subarray(0, 12));
    decipher.setAuthTag(raw.subarray(12, 28));
    const plain = Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
    const [userId, category] = JSON.parse(plain) as [unknown, unknown];
    if (typeof userId !== 'string' || !/^\d{1,18}$/.test(userId) || typeof category !== 'string' || !isEmailCategory(category)) return null;
    return { userId, category };
  } catch {
    return null;
  }
}

// Che bớt địa chỉ để hiện trên giao diện/thông báo web: "ng***@gmail.com".
export function maskEmail(address: string): string {
  const [local, domain] = address.split('@');
  if (!domain) return '***';
  return `${local.slice(0, Math.min(2, local.length))}***@${domain}`;
}
