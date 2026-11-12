import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';

// Định dạng tệp sao lưu đã mã hoá (AES-256-GCM):
//   "PVHBK1" (6 byte) | IV (12 byte) | dữ liệu đã mã hoá | auth tag (16 byte)
// Sai khoá hoặc tệp bị sửa thì giải mã báo lỗi (auth tag không khớp). Mã hoá/giải mã theo luồng, không nạp cả tệp vào RAM.
export const BACKUP_MAGIC = Buffer.from('PVHBK1');
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = BACKUP_MAGIC.length + IV_BYTES;

export function parseBackupKey(base64: string): Buffer {
  const key = Buffer.from(base64, 'base64');
  if (key.length !== 32) throw new Error('BACKUP_ENCRYPTION_KEY phải là 32 byte dạng base64');
  return key;
}

export async function encryptFile(source: string, target: string, key: Buffer): Promise<void> {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const out = createWriteStream(target);
  out.write(Buffer.concat([BACKUP_MAGIC, iv]));
  // Giữ luồng ghi mở sau khi mã hoá xong để nối auth tag vào cuối.
  await pipeline(createReadStream(source), cipher, out, { end: false });
  await new Promise<void>((resolve, reject) => out.end(cipher.getAuthTag(), (err?: Error | null) => (err ? reject(err) : resolve())));
}

export async function decryptFile(source: string, target: string, key: Buffer): Promise<void> {
  const { size } = await stat(source);
  if (size < HEADER_BYTES + TAG_BYTES) throw new Error('Tệp quá ngắn, không phải bản sao lưu PVH');
  const handle = await open(source, 'r');
  let header: Buffer;
  let tag: Buffer;
  try {
    header = Buffer.alloc(HEADER_BYTES);
    await handle.read(header, 0, HEADER_BYTES, 0);
    tag = Buffer.alloc(TAG_BYTES);
    await handle.read(tag, 0, TAG_BYTES, size - TAG_BYTES);
  } finally {
    await handle.close();
  }
  if (!header.subarray(0, BACKUP_MAGIC.length).equals(BACKUP_MAGIC)) throw new Error('Không phải tệp sao lưu PVH (sai phần đầu tệp)');
  const decipher = createDecipheriv('aes-256-gcm', key, header.subarray(BACKUP_MAGIC.length));
  decipher.setAuthTag(tag);
  try {
    await pipeline(createReadStream(source, { start: HEADER_BYTES, end: size - TAG_BYTES - 1 }), decipher, createWriteStream(target));
  } catch (err) {
    throw new Error(`Giải mã thất bại (sai khoá hoặc tệp đã bị sửa): ${err instanceof Error ? err.message : String(err)}`);
  }
}

