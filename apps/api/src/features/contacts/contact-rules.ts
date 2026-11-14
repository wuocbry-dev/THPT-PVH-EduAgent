import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

// Hàm thuần chống spam form liên hệ (bước 37). Không dùng CAPTCHA bên thứ ba.

// Số liên kết trong văn bản (http://, https://, www.).
export function countLinks(text: string): number {
  return (text.match(/\b(?:https?:\/\/|www\.)\S+/gi) ?? []).length;
}

// Token form: thời điểm mở form (ms) + chuỗi ngẫu nhiên, ký HMAC. Không cần lưu ở máy chủ.
export function signFormToken(secret: string, issuedAt: number, nonce = randomBytes(9).toString('base64url')): string {
  const payload = `${issuedAt}.${nonce}`;
  return `${payload}.${mac(secret, payload)}`;
}

export type FormTokenCheck = 'ok' | 'invalid' | 'too_fast' | 'expired';

// Sai chữ ký/định dạng → invalid; gửi sớm hơn `minFillMs` sau khi mở form → too_fast; quá `ttlMs` → expired.
export function checkFormToken(secret: string, token: string | undefined, now: number, minFillMs: number, ttlMs: number): FormTokenCheck {
  const parts = (token ?? '').split('.');
  if (parts.length !== 3 || !/^\d{1,15}$/.test(parts[0])) return 'invalid';
  const expected = Buffer.from(mac(secret, `${parts[0]}.${parts[1]}`));
  const actual = Buffer.from(parts[2]);
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return 'invalid';
  const age = now - Number(parts[0]);
  if (age < 0) return 'invalid';
  if (age < minFillMs) return 'too_fast';
  if (age > ttlMs) return 'expired';
  return 'ok';
}

function mac(secret: string, payload: string): string {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}
