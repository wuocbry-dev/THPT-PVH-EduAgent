import { randomBytes } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { decryptFile, encryptFile, parseBackupKey } from './backup-crypto.js';
import { BACKUP_KEY, backupIsStale, backupObjectKey, backupsToKeep, pgDumpArgs } from './backup-rules.js';

// Mốc giờ Việt Nam: 02:00 ngày d tháng 11/2026 (= 19:00 UTC ngày hôm trước).
const vnAt = (day: number, hour = 2) => new Date(Date.UTC(2026, 10, day, hour - 7, 0));

describe('backupObjectKey', () => {
  it('đặt tên theo giờ Việt Nam, khớp mẫu khoá', () => {
    expect(backupObjectKey(vnAt(13))).toBe('backup-20261113-0200.dump.enc');
    expect(backupObjectKey(vnAt(13), 2)).toBe('backup-20261113-0200-2.dump.enc');
    expect(BACKUP_KEY.test(backupObjectKey(vnAt(13)))).toBe(true);
    expect(BACKUP_KEY.test('lib-x.pdf')).toBe(false);
    expect(BACKUP_KEY.test('backup-20261113-0200.dump.enc/../x')).toBe(false);
  });
});

describe('backupsToKeep – giữ 7 ngày + 4 Chủ nhật', () => {
  it('giữ bản mới nhất của 7 ngày gần nhất và 4 Chủ nhật gần nhất, bỏ phần còn lại', () => {
    // 1/11/2026 là Chủ nhật. 40 ngày, mỗi ngày một bản lúc 02:00, ngày 30 có thêm bản chạy tay lúc 10:00.
    const items = Array.from({ length: 40 }, (_, i) => ({ id: `d${i + 1}`, startedAt: new Date(Date.UTC(2026, 10, 1 + i, -5)) }));
    items.push({ id: 'd30-tay', startedAt: new Date(Date.UTC(2026, 10, 30, 3)) });
    const keep = backupsToKeep(items);
    // 7 ngày gần nhất: 4/12 … 10/12 (d34…d40).
    for (const id of ['d34', 'd35', 'd36', 'd37', 'd38', 'd39', 'd40']) expect(keep.has(id)).toBe(true);
    // Chủ nhật: 6/12 (d36, đã giữ), 29/11 (d29), 22/11 (d22), 15/11 (d15); 8/11 (d8) là Chủ nhật thứ 5 → bỏ.
    for (const id of ['d29', 'd22', 'd15']) expect(keep.has(id)).toBe(true);
    expect(keep.has('d8')).toBe(false);
    expect(keep.has('d1')).toBe(false);
    // Ngày 30 có 2 bản: chỉ tính bản mới nhất của ngày (nhưng ngày 30 không trong 7 ngày gần nhất nên cả hai bị bỏ).
    expect(keep.has('d30-tay')).toBe(false);
    expect(keep.size).toBe(10);
  });

  it('hai bản cùng ngày: giữ bản mới hơn', () => {
    const keep = backupsToKeep([
      { id: 'sang', startedAt: vnAt(13, 2) },
      { id: 'chieu', startedAt: vnAt(13, 15) },
    ]);
    expect([...keep]).toEqual(['chieu']);
  });

  it('ít hơn 7 ngày thì giữ hết', () => {
    expect(backupsToKeep([{ id: 'a', startedAt: vnAt(1) }, { id: 'b', startedAt: vnAt(2) }]).size).toBe(2);
  });
});

describe('backupIsStale', () => {
  it('quá 26 giờ hoặc chưa có bản nào thì quá hạn', () => {
    const now = vnAt(13, 6);
    expect(backupIsStale(null, now)).toBe(true);
    expect(backupIsStale(vnAt(13, 2), now)).toBe(false);
    expect(backupIsStale(new Date(now.getTime() - 26 * 3600_000 + 1000), now)).toBe(false);
    expect(backupIsStale(new Date(now.getTime() - 27 * 3600_000), now)).toBe(true);
  });
});

describe('pgDumpArgs', () => {
  it('mật khẩu không nằm trong tham số dòng lệnh', () => {
    const { args, password } = pgDumpArgs('postgresql://pvh:b%C3%AD%20m%E1%BA%ADt@localhost:5433/pvh_eduagent?schema=public', 'out.dump');
    expect(password).toBe('bí mật');
    expect(args.join(' ')).not.toContain('mật');
    expect(args).toEqual(expect.arrayContaining(['--format=custom', '--host=localhost', '--port=5433', '--username=pvh', '--dbname=pvh_eduagent', '--file=out.dump']));
  });
});

describe('backup-crypto – AES-256-GCM theo luồng', () => {
  let dir: string;
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), 'pvh-backup-'));
  });
  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('mã hoá rồi giải mã ra đúng nội dung; tệp mã hoá không chứa dữ liệu gốc', async () => {
    const key = randomBytes(32);
    const data = Buffer.concat([Buffer.from('PGDMP bảng điểm '), randomBytes(200_000)]);
    await writeFile(join(dir, 'a.dump'), data);
    await encryptFile(join(dir, 'a.dump'), join(dir, 'a.enc'), key);
    const enc = await readFile(join(dir, 'a.enc'));
    expect(enc.subarray(0, 6).toString()).toBe('PVHBK1');
    expect(enc.length).toBe(data.length + 6 + 12 + 16);
    expect(enc.includes(Buffer.from('bảng điểm'))).toBe(false);
    await decryptFile(join(dir, 'a.enc'), join(dir, 'a.out'), key);
    expect((await readFile(join(dir, 'a.out'))).equals(data)).toBe(true);
  });

  it('sai khoá hoặc tệp bị sửa thì báo lỗi', async () => {
    const key = randomBytes(32);
    await writeFile(join(dir, 'b.dump'), 'nội dung');
    await encryptFile(join(dir, 'b.dump'), join(dir, 'b.enc'), key);
    await expect(decryptFile(join(dir, 'b.enc'), join(dir, 'b.out'), randomBytes(32))).rejects.toThrow(/Giải mã thất bại/);
    const enc = await readFile(join(dir, 'b.enc'));
    enc[20] ^= 1;
    await writeFile(join(dir, 'b2.enc'), enc);
    await expect(decryptFile(join(dir, 'b2.enc'), join(dir, 'b2.out'), key)).rejects.toThrow(/Giải mã thất bại/);
    await writeFile(join(dir, 'c.enc'), 'không phải bản sao lưu nhưng đủ dài hơn ba mươi tư byte');
    await expect(decryptFile(join(dir, 'c.enc'), join(dir, 'c.out'), key)).rejects.toThrow(/Không phải tệp sao lưu/);
  });

  it('parseBackupKey chỉ nhận đúng 32 byte', () => {
    expect(parseBackupKey(randomBytes(32).toString('base64')).length).toBe(32);
    expect(() => parseBackupKey(randomBytes(16).toString('base64'))).toThrow(/32 byte/);
  });
});
