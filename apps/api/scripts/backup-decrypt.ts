// Giải mã một bản sao lưu đã tải về (bước 32):
//   pnpm --filter api db:backup-decrypt <tệp .dump.enc> [tệp ra .dump]
// Khoá lấy từ BACKUP_ENCRYPTION_KEY trong apps/api/.env (hoặc biến môi trường). Tệp ra là định dạng custom của pg_dump,
// khôi phục bằng pg_restore (xem docs/09-sao-luu-khoi-phuc.md). Không in khoá ra màn hình.
import 'dotenv/config';
import { existsSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import { decryptFile, parseBackupKey } from '../src/features/backup/backup-crypto.js';

async function main(): Promise<void> {
  const [input, output = input?.replace(/\.enc$/, '') ?? ''] = process.argv.slice(2);
  if (!input || !output || output === input) {
    console.error('Cách dùng: pnpm --filter api db:backup-decrypt <tệp .dump.enc> [tệp ra .dump]');
    process.exit(2);
  }
  const key = process.env.BACKUP_ENCRYPTION_KEY;
  if (!key) {
    console.error('Thiếu BACKUP_ENCRYPTION_KEY (đặt trong apps/api/.env hoặc biến môi trường).');
    process.exit(2);
  }
  if (existsSync(output)) {
    console.error(`Tệp ra đã tồn tại, không ghi đè: ${output}`);
    process.exit(2);
  }
  await decryptFile(input, output, parseBackupKey(key));
  console.log(`Đã giải mã: ${output} (${((await stat(output)).size / 1024 / 1024).toFixed(1)} MB). Khôi phục bằng pg_restore theo docs/09.`);
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
