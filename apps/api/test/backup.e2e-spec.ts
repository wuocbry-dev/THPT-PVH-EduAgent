// Bước 32 – sao lưu CSDL: chạy pg_dump thật trên CSDL test (nếu máy có pg_dump, không thì giả lập), mã hoá AES-256-GCM,
// đưa lên kho riêng tư (driver local trong e2e), tải về phải nhập lại mật khẩu, giữ 7 ngày + 4 Chủ nhật, lỗi thì cảnh báo.
// e2e dùng CSDL test riêng nên được xoá sạch bảng backups trước/sau.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import type { BackupDto, BackupOverviewDto } from '@pvh/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/bootstrap/configure-app.js';
import { decryptFile, encryptFile } from './../src/features/backup/backup-crypto.js';
import { BackupService } from './../src/features/backup/backup.service.js';
import { MonitoringAlertsService } from './../src/features/monitoring/monitoring-alerts.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { LocalPrivateStorageService } from './../src/infrastructure/storage/local-private-storage.service.js';
import { PrivateStorageService } from './../src/infrastructure/storage/private-storage.service.js';
import { resetLimits } from './reset-limits.js';

const PASSWORD = 'Pvh@2026';
const ADMIN = 'admin@pvh.edu.vn';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const TEACHER = 'gv.toan@pvh.edu.vn';
const KEY = Buffer.from(process.env.BACKUP_ENCRYPTION_KEY!, 'base64');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// Có pg_dump thật trên máy thì dùng, không thì giả lập (ghi một tệp giả có phần đầu như định dạng custom).
const realPgDump = spawnSync(process.env.PG_DUMP_PATH ?? 'pg_dump', ['--version'], { encoding: 'utf8' }).status === 0;

describe('Sao lưu CSDL (bước 32, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let backups: BackupService;
  let alerts: MonitoringAlertsService;
  let storage: LocalPrivateStorageService;
  let admin: ReturnType<typeof request.agent>;

  const login = async (email: string) => {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return agent;
  };

  const waitDone = async (id: string): Promise<BackupDto> => {
    for (let i = 0; i < 120; i++) {
      const { body } = await admin.get('/backups').expect(200);
      const row = (body as BackupOverviewDto).items.find((b) => b.id === id);
      if (row && row.status !== 'RUNNING') return row;
      await sleep(250);
    }
    throw new Error('Sao lưu chạy quá lâu');
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app, { accessLog: false });
    await app.init();
    await resetLimits(app, ['login']);
    prisma = app.get(PrismaService);
    backups = app.get(BackupService);
    alerts = app.get(MonitoringAlertsService);
    storage = app.get(PrivateStorageService) as LocalPrivateStorageService;
    expect(storage).toBeInstanceOf(LocalPrivateStorageService);
    await prisma.backup.deleteMany();
    admin = await login(ADMIN);
  });

  afterEach(() => {
    alerts.enabled = false;
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.backup.deleteMany();
    await prisma.systemAlert.deleteMany({ where: { key: 'backup:failed' } });
    await app.close();
  });

  const fakeDumpIfNeeded = () => {
    if (realPgDump) return;
    vi.spyOn(backups as unknown as { pgDump: (out: string) => Promise<void> }, 'pgDump').mockImplementation((out) =>
      writeFile(out, Buffer.concat([Buffer.from('PGDMP'), Buffer.alloc(4096, 1)])),
    );
  };

  it('quyền: giáo viên 403 khi xem; BGH xem được nhưng không sao lưu ngay hay tải về được (thiếu setting:manage)', async () => {
    const teacher = await login(TEACHER);
    await teacher.get('/backups').expect(403);
    const principal = await login(PRINCIPAL);
    const { body } = await principal.get('/backups').expect(200);
    expect(body).toMatchObject({ enabled: false, time: '02:00', storage: 'local', items: [] });
    await principal.post('/backups').expect(403);
    await principal.post('/backups/1/download').send({ password: PASSWORD }).expect(403);
  });

  it(`sao lưu ngay: ${realPgDump ? 'pg_dump thật' : 'pg_dump giả lập'} → mã hoá → kho riêng tư; tải về phải nhập lại mật khẩu`, async () => {
    fakeDumpIfNeeded();
    const { body: started } = await admin.post('/backups').expect(201);
    expect(started.status).toBe('RUNNING');
    const done = await waitDone(started.id);
    expect(done).toMatchObject({ status: 'SUCCESS', trigger: 'manual', triggeredByName: expect.any(String), error: null });
    expect(done.sizeBytes).toBeGreaterThan(34);

    // Tệp trên kho: tên backup-yyyyMMdd-HHmm.dump.enc, đã mã hoá (không có chữ "PGDMP"), giải mã ra định dạng custom.
    const row = await prisma.backup.findUniqueOrThrow({ where: { id: BigInt(done.id) } });
    expect(row.objectKey).toMatch(/^backup-\d{8}-\d{4}(-\d+)?\.dump\.enc$/);
    const file = join(storage.dir, row.objectKey!);
    const enc = await readFile(file);
    expect(enc.subarray(0, 6).toString()).toBe('PVHBK1');
    expect(enc.includes(Buffer.from('PGDMP'))).toBe(false);
    const dir = await mkdtemp(join(tmpdir(), 'pvh-e2e-backup-'));
    try {
      await decryptFile(file, join(dir, 'out.dump'), KEY);
      expect((await readFile(join(dir, 'out.dump'))).subarray(0, 5).toString()).toBe('PGDMP');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }

    // Tải về: sai mật khẩu 400, đúng thì URL token 5 phút; audit không chứa URL/token.
    await admin.post(`/backups/${done.id}/download`).send({ password: 'sai-mat-khau' }).expect(400);
    await admin.post(`/backups/${done.id}/download`).send({}).expect(400);
    const { body: dl } = await admin.post(`/backups/${done.id}/download`).send({ password: PASSWORD }).expect(200);
    expect(dl.url).toMatch(new RegExp(`^/backups/files/${done.id}\\?token=`));
    const res = await request(app.getHttpServer()).get(dl.url).buffer(true).parse((r, cb) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toContain('attachment');
    expect((res.body as Buffer).equals(enc)).toBe(true);
    await request(app.getHttpServer()).get(`${dl.url}x`).expect(404);
    await request(app.getHttpServer()).get(`/backups/files/${done.id}`).expect(404);
    const audits = await prisma.auditLog.findMany({ where: { action: { startsWith: 'backup.' }, targetId: BigInt(done.id) } });
    expect(audits.map((a) => a.action).sort()).toEqual(['backup.create', 'backup.download']);
    expect(JSON.stringify(audits.map((a) => a.payload))).not.toMatch(/token|backups\/files/);
  });

  it('đang có lượt chạy thì 409; lượt RUNNING bị bỏ dở quá 2 giờ được đánh dấu lỗi', async () => {
    const running = await prisma.backup.create({ data: { status: 'RUNNING', trigger: 'manual' } });
    await admin.post('/backups').expect(409);
    await prisma.backup.update({ where: { id: running.id }, data: { startedAt: new Date(Date.now() - 3 * 3600_000) } });
    fakeDumpIfNeeded();
    const { body } = await admin.post('/backups').expect(201);
    await waitDone(body.id);
    expect((await prisma.backup.findUniqueOrThrow({ where: { id: running.id } })).status).toBe('FAILED');
  });

  it('lỗi pg_dump: bản ghi FAILED với thông điệp đã làm sạch (không lộ chuỗi kết nối), mở cảnh báo; chạy lại thành công thì đóng', async () => {
    alerts.enabled = true;
    vi.spyOn(backups as unknown as { pgDump: (out: string) => Promise<void> }, 'pgDump').mockRejectedValue(
      new Error('pg_dump: error: connection to server at "localhost" failed: postgresql://pvh:matkhau@localhost:5432/x'),
    );
    const { body } = await admin.post('/backups').expect(201);
    const failed = await waitDone(body.id);
    expect(failed.status).toBe('FAILED');
    expect(failed.error).not.toContain('matkhau');
    expect(failed.error).toContain('<url>');
    const alert = await prisma.systemAlert.findFirst({ where: { key: 'backup:failed', resolvedAt: null } });
    expect(alert?.kind).toBe('backup');
    expect(alert?.detail ?? '').not.toContain('matkhau');

    vi.restoreAllMocks();
    fakeDumpIfNeeded();
    const { body: again } = await admin.post('/backups').expect(201);
    expect((await waitDone(again.id)).status).toBe('SUCCESS');
    expect(await prisma.systemAlert.count({ where: { key: 'backup:failed', resolvedAt: null } })).toBe(0);
  });

  it('giữ 7 bản theo ngày + 4 Chủ nhật: bản cũ hơn bị xoá khỏi kho và đánh dấu đã xoá', async () => {
    await prisma.backup.deleteMany();
    // 30 ngày bản sao lưu lúc 02:00 giờ Việt Nam, từ Chủ nhật 1/11/2026.
    const dir = await mkdtemp(join(tmpdir(), 'pvh-e2e-prune-'));
    const ids: bigint[] = [];
    try {
      await writeFile(join(dir, 'x'), 'x');
      for (let i = 0; i < 30; i++) {
        const startedAt = new Date(Date.UTC(2026, 10, 1 + i, -5));
        const key = `backup-202611${String(1 + i).padStart(2, '0')}-0200.dump.enc`;
        await encryptFile(join(dir, 'x'), join(dir, key), KEY);
        await storage.putFile(key, join(dir, key));
        ids.push((await prisma.backup.create({ data: { status: 'SUCCESS', trigger: 'schedule', startedAt, finishedAt: startedAt, objectKey: key, sizeBytes: 35n } })).id);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    expect(await backups.prune(new Date(Date.UTC(2026, 11, 1)))).toBe(30 - 10);
    const rows = await prisma.backup.findMany({ where: { id: { in: ids } }, orderBy: { startedAt: 'asc' } });
    const kept = rows.filter((r) => !r.deletedAt).map((r) => r.objectKey!.slice(7, 15));
    // 7 ngày gần nhất 24–30/11 + Chủ nhật 22, 15, 8/11 (29/11 đã nằm trong 7 ngày).
    expect(kept).toEqual(['20261108', '20261115', '20261122', '20261124', '20261125', '20261126', '20261127', '20261128', '20261129', '20261130']);
    for (const r of rows) expect(existsSync(join(storage.dir, r.objectKey!))).toBe(!r.deletedAt);
    // Bản đã xoá không tải về được.
    const gone = rows.find((r) => r.deletedAt)!;
    await admin.post(`/backups/${gone.id}/download`).send({ password: PASSWORD }).expect(404);
  });
});
