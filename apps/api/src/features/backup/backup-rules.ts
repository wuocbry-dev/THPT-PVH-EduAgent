import { BACKUP_KEEP_DAILY, BACKUP_KEEP_WEEKLY, BACKUP_STALE_HOURS } from '@pvh/shared';

// Hàm thuần của phân hệ sao lưu (bước 32), có unit test (backup-rules.spec.ts).

const VN_OFFSET_MS = 7 * 60 * 60 * 1000; // Việt Nam không đổi giờ theo mùa
const pad = (n: number) => String(n).padStart(2, '0');

// Ngày giờ Việt Nam của một thời điểm (dùng phần UTC của mốc đã cộng 7 giờ).
function vn(date: Date) {
  const d = new Date(date.getTime() + VN_OFFSET_MS);
  return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), min: d.getUTCMinutes(), weekday: d.getUTCDay() };
}

// Khoá object: backup-yyyyMMdd-HHmm.dump.enc (giờ Việt Nam). Trùng phút thì thêm hậu tố -2, -3…
export function backupObjectKey(at: Date, suffix = 0): string {
  const t = vn(at);
  return `backup-${t.y}${pad(t.m)}${pad(t.d)}-${pad(t.h)}${pad(t.min)}${suffix > 1 ? `-${suffix}` : ''}.dump.enc`;
}

export { BACKUP_KEY } from '../../infrastructure/storage/private-types.js';

export function backupFilename(key: string): string {
  return key; // tên tệp tải về đúng bằng khoá (không có dữ liệu người dùng)
}

const dayKey = (at: Date) => {
  const t = vn(at);
  return `${t.y}-${pad(t.m)}-${pad(t.d)}`;
};

// Chọn các bản thành công cần GIỮ: bản mới nhất của mỗi ngày trong 7 ngày (có bản) gần nhất + bản mới nhất của mỗi
// Chủ nhật trong 4 Chủ nhật (có bản) gần nhất, theo giờ Việt Nam. Các bản còn lại bị xoá khỏi kho.
export function backupsToKeep(items: { id: string; startedAt: Date }[]): Set<string> {
  const sorted = [...items].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
  const latestPerDay = new Map<string, { id: string; startedAt: Date }>();
  for (const item of sorted) {
    const key = dayKey(item.startedAt);
    if (!latestPerDay.has(key)) latestPerDay.set(key, item);
  }
  const days = [...latestPerDay.values()]; // đã theo thứ tự mới → cũ
  const keep = new Set(days.slice(0, BACKUP_KEEP_DAILY).map((x) => x.id));
  for (const sunday of days.filter((x) => vn(x.startedAt).weekday === 0).slice(0, BACKUP_KEEP_WEEKLY)) keep.add(sunday.id);
  return keep;
}

// Bản thành công gần nhất quá BACKUP_STALE_HOURS giờ (hoặc chưa có) thì coi là quá hạn.
export function backupIsStale(lastSuccessAt: Date | null, now: Date): boolean {
  return !lastSuccessAt || now.getTime() - lastSuccessAt.getTime() > BACKUP_STALE_HOURS * 60 * 60 * 1000;
}

// Tham số pg_dump từ chuỗi kết nối: máy chủ, cổng, tài khoản, tên CSDL. Mật khẩu KHÔNG nằm trong tham số
// (trả riêng để đặt vào biến môi trường PGPASSWORD của tiến trình con).
export function pgDumpArgs(databaseUrl: string, outFile: string): { args: string[]; password: string } {
  const url = new URL(databaseUrl);
  const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
  if (!database) throw new Error('DATABASE_URL thiếu tên CSDL');
  const args = [
    '--format=custom',
    '--no-owner',
    '--no-privileges',
    `--file=${outFile}`,
    `--host=${url.hostname}`,
    `--port=${url.port || '5432'}`,
    `--username=${decodeURIComponent(url.username)}`,
    `--dbname=${database}`,
  ];
  return { args, password: decodeURIComponent(url.password) };
}
