import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

// Bước 54 – mã truy cập Fanpage chỉ lưu MÃ HOÁ trong CSDL (social_accounts.token_enc), cùng cách backup-crypto.ts:
//   IV (12 byte) | auth tag (16 byte) | bản mã   (AES-256-GCM, khoá SOCIAL_TOKEN_KEY 32 byte)
// Sai khoá hoặc dữ liệu bị sửa → lỗi (auth tag không khớp). Không bao giờ ghi mã gốc ra log, audit, phản hồi API.
const IV_BYTES = 12;
const TAG_BYTES = 16;

export function parseTokenKey(base64: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) throw new Error('SOCIAL_TOKEN_KEY phải là 32 byte dạng base64');
  return key;
}

export function encryptToken(token: string, key: Buffer): Buffer {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), body]);
}

export function decryptToken(data: Uint8Array, key: Buffer): string {
  const buf = Buffer.from(data);
  if (buf.length <= IV_BYTES + TAG_BYTES) throw new Error('Mã đã lưu bị hỏng');
  const decipher = createDecipheriv('aes-256-gcm', key, buf.subarray(0, IV_BYTES));
  decipher.setAuthTag(buf.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
  try {
    return Buffer.concat([decipher.update(buf.subarray(IV_BYTES + TAG_BYTES)), decipher.final()]).toString('utf8');
  } catch {
    throw new Error('Không giải mã được mã truy cập (sai khoá mã hoá hoặc dữ liệu bị sửa)');
  }
}
