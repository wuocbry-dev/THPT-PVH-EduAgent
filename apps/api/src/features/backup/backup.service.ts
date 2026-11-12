import { spawn } from 'node:child_process';
import { mkdtemp, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { BackupDownloadDto, BackupDto, BackupOverviewDto } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Env } from '../../config/env.validation.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RateLimitService } from '../../infrastructure/rate-limit/rate-limit.service.js';
import { LocalPrivateStorageService } from '../../infrastructure/storage/local-private-storage.service.js';
import { PrivateStorageService } from '../../infrastructure/storage/private-storage.service.js';
import { AuditLogService, type AuditChannel } from '../audit-log/audit-log.service.js';
import { verifyPassword } from '../auth/password.js';
import { MonitoringAlertsService } from '../monitoring/monitoring-alerts.service.js';
import { sanitizeErrorMessage } from '../monitoring/monitoring-rules.js';
import { SettingsService } from '../settings/settings.service.js';
import { encryptFile, parseBackupKey } from './backup-crypto.js';
import { BACKUP_KEY, backupIsStale, backupObjectKey, backupsToKeep, pgDumpArgs } from './backup-rules.js';

const MIME = 'application/octet-stream';
const ALERT_KEY = 'backup:failed';
// Một bản đang chạy quá ngần này coi như đã chết (máy chủ khởi động lại giữa chừng), cho phép chạy bản mới.
const RUNNING_STALE_MS = 2 * 60 * 60 * 1000;
const PASSWORD_FAILURES_MAX = 5;
const PASSWORD_WINDOW_SEC = 15 * 60;
// Bản lỗi giữ trong danh sách 30 ngày để tra cứu, sau đó xoá dòng.
const FAILED_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;

type BackupRow = Awaited<ReturnType<PrismaService['backup']['findFirstOrThrow']>> & { triggerer?: { fullName: string } | null };

// Sao lưu CSDL (bước 32): pg_dump --format=custom → mã hoá AES-256-GCM (BACKUP_ENCRYPTION_KEY) → kho riêng tư
// (PrivateStorageService, khoá backup-<yyyyMMdd-HHmm>.dump.enc), giữ 7 ngày + 4 Chủ nhật. Không có nút khôi phục trên web
// (xem docs/09-sao-luu-khoi-phuc.md). Xem cần system:read; sao lưu ngay và tải về cần setting:manage (tải về phải nhập lại
// mật khẩu). Không bao giờ ghi chuỗi kết nối, mật khẩu hay URL ký sẵn vào log, CSDL hay audit.
@Injectable()
export class BackupService {
  private readonly logger = new Logger(BackupService.name);
  readonly enabled: boolean;
  private readonly key: Buffer | null;
  private readonly databaseUrl: string;
  private readonly pgDumpPath: string;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: PrivateStorageService,
    private readonly settings: SettingsService,
    private readonly alerts: MonitoringAlertsService,
    private readonly audit: AuditLogService,
    private readonly limits: RateLimitService,
    config: ConfigService<Env, true>,
  ) {
    this.enabled = config.get('BACKUP_ENABLED', { infer: true });
    const key = config.get('BACKUP_ENCRYPTION_KEY', { infer: true });
    this.key = key ? parseBackupKey(key) : null;
    this.databaseUrl = config.get('DATABASE_URL', { infer: true });
    this.pgDumpPath = config.get('PG_DUMP_PATH', { infer: true });
  }

  // ───────────── Trang /admin/sao-luu ─────────────

  async overview(actor: AuthUser): Promise<BackupOverviewDto> {
    assertPermission(actor, 'system:read');
    const rows = await this.prisma.backup.findMany({
      orderBy: { startedAt: 'desc' },
      take: 60,
      include: { triggerer: { select: { fullName: true } } },
    });
    const last = await this.lastSuccessAt();
    return {
      enabled: this.enabled,
      time: await this.settings.effective('backup.time'),
      storage: this.storage.driver,
      lastSuccessAt: last?.toISOString() ?? null,
      stale: this.enabled && backupIsStale(last, new Date()),
      items: rows.map(toDto),
    };
  }

  // "Sao lưu ngay": tạo bản ghi RUNNING rồi chạy nền; trang tự tải lại để thấy kết quả.
  async triggerNow(actor: AuthUser, ip?: string): Promise<BackupDto> {
    assertPermission(actor, 'setting:manage');
    if (!this.key) throw new ServiceUnavailableException('Chưa cấu hình BACKUP_ENCRYPTION_KEY trong .env của API nên chưa sao lưu được');
    const row = await this.start('manual', actor.id);
    await this.audit.record({ userId: actor.id, channel: 'web', action: 'backup.create', targetType: 'backup', targetId: row.id.toString(), ok: true, ip });
    void this.execute(row.id, 'web', actor.id).catch((err) => this.logger.error(`Sao lưu ${row.id} lỗi ngoài dự kiến: ${sanitizeErrorMessage(String(err))}`));
    return toDto(row);
  }

  // Tải về: nhập lại mật khẩu, nhận URL ký sẵn 5 phút (không ghi URL vào audit).
  async download(actor: AuthUser, id: string, password: string, ip?: string): Promise<BackupDownloadDto> {
    assertPermission(actor, 'setting:manage');
    await this.confirmPassword(actor, password);
    const row = await this.prisma.backup.findUnique({ where: { id: parseId(id) } });
    if (!row || row.status !== 'SUCCESS' || !row.objectKey || row.deletedAt) throw new NotFoundException('Không tìm thấy bản sao lưu');
    const read = await this.storage.presignGet({
      id: row.id.toString(),
      key: row.objectKey,
      mimeType: MIME,
      download: true,
      filename: row.objectKey,
      route: 'backup',
    });
    await this.audit.record({ userId: actor.id, channel: 'web', action: 'backup.download', targetType: 'backup', targetId: row.id.toString(), ok: true, ip });
    return { url: read.url, expiresAt: read.expiresAt.toISOString(), filename: row.objectKey };
  }

  // Driver local: đọc tệp qua GET /backups/files/:id?token= (token HMAC 5 phút, chỉ nhận khoá backup-…).
  async resolveLocalFile(id: string, token: string): Promise<{ root: string; name: string }> {
    if (!(this.storage instanceof LocalPrivateStorageService)) throw new NotFoundException('Không tìm thấy tệp');
    const claims = this.storage.verifyToken(token, 'get', BACKUP_KEY);
    if (!claims || claims.id !== id) throw new NotFoundException('Liên kết tải đã hết hạn hoặc không hợp lệ');
    const row = await this.prisma.backup.findUnique({ where: { id: parseId(id) }, select: { objectKey: true, deletedAt: true } });
    if (!row || row.objectKey !== claims.key || row.deletedAt) throw new NotFoundException('Không tìm thấy tệp');
    return { root: this.storage.dir, name: claims.key };
  }

  // ───────────── Job hằng đêm (hàng đợi monitoring) ─────────────

  async runScheduled(): Promise<void> {
    if (!this.enabled) return;
    if (!this.key) {
      await this.alerts.open('backup', ALERT_KEY, 'Chưa sao lưu được', 'Thiếu BACKUP_ENCRYPTION_KEY trong .env của API.').catch(() => null);
      return;
    }
    let row: { id: bigint };
    try {
      row = await this.start('schedule', null);
    } catch (err) {
      if (err instanceof ConflictException) return; // đang có bản chạy tay
      throw err;
    }
    await this.execute(row.id, 'scheduler', null);
  }

  // Chạy một lượt sao lưu đã có bản ghi RUNNING. Trả bản ghi cuối cùng (SUCCESS/FAILED). Không ném lỗi ra ngoài.
  async execute(id: bigint, channel: AuditChannel, actorId: string | null): Promise<BackupDto> {
    const dir = await mkdtemp(join(tmpdir(), 'pvh-backup-'));
    const dump = join(dir, 'db.dump');
    const encrypted = join(dir, 'db.dump.enc');
    try {
      await this.pgDump(dump);
      await encryptFile(dump, encrypted, this.key!);
      const { size } = await stat(encrypted);
      const row = await this.prisma.backup.findUniqueOrThrow({ where: { id } });
      const key = await this.freeKey(row.startedAt);
      await this.storage.putFile(key, encrypted, size, MIME);
      const done = await this.prisma.backup.update({
        where: { id },
        data: { status: 'SUCCESS', finishedAt: new Date(), objectKey: key, sizeBytes: BigInt(size) },
        include: { triggerer: { select: { fullName: true } } },
      });
      await this.alerts.resolveByKey(ALERT_KEY, { title: 'Sao lưu đã chạy lại bình thường' }).catch(() => 0);
      await this.prune().catch((err) => this.logger.error(`Không dọn được bản sao lưu cũ: ${sanitizeErrorMessage(String(err))}`));
      if (channel === 'scheduler') {
        await this.audit.record({ userId: actorId, channel, action: 'backup.create', targetType: 'backup', targetId: id.toString(), ok: true });
      }
      return toDto(done);
    } catch (err) {
      const message = sanitizeErrorMessage(err instanceof Error ? err.message : String(err));
      this.logger.error(`Sao lưu ${id} lỗi: ${message}`);
      const failed = await this.prisma.backup.update({
        where: { id },
        data: { status: 'FAILED', finishedAt: new Date(), error: message.slice(0, 500) },
        include: { triggerer: { select: { fullName: true } } },
      });
      await this.alerts.open('backup', ALERT_KEY, 'Sao lưu bị lỗi', message).catch(() => null);
      await this.audit.record({ userId: actorId, channel, action: 'backup.failed', targetType: 'backup', targetId: id.toString(), ok: false, error: message });
      return toDto(failed);
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }

  // Giữ 7 ngày + 4 Chủ nhật: xoá object các bản còn lại và đánh dấu deleted_at; bản lỗi quá 30 ngày thì xoá dòng.
  async prune(now = new Date()): Promise<number> {
    const live = await this.prisma.backup.findMany({
      where: { status: 'SUCCESS', deletedAt: null, objectKey: { not: null } },
      select: { id: true, startedAt: true, objectKey: true },
    });
    const keep = backupsToKeep(live.map((b) => ({ id: b.id.toString(), startedAt: b.startedAt })));
    let removed = 0;
    for (const b of live) {
      if (keep.has(b.id.toString())) continue;
      await this.storage.delete(b.objectKey!);
      await this.prisma.backup.updateMany({ where: { id: b.id }, data: { deletedAt: now } });
      removed++;
    }
    await this.prisma.backup.deleteMany({ where: { status: 'FAILED', startedAt: { lt: new Date(now.getTime() - FAILED_RETENTION_MS) } } });
    return removed;
  }

  // ───────────── Nội bộ ─────────────

  private async lastSuccessAt(): Promise<Date | null> {
    const row = await this.prisma.backup.findFirst({ where: { status: 'SUCCESS' }, orderBy: { startedAt: 'desc' }, select: { startedAt: true } });
    return row?.startedAt ?? null;
  }

  // Tạo bản ghi RUNNING; đang có bản chạy (chưa quá 2 giờ) thì 409. Bản RUNNING quá 2 giờ (máy chủ dừng giữa chừng) → FAILED.
  private async start(trigger: 'manual' | 'schedule', actorId: string | null) {
    const cutoff = new Date(Date.now() - RUNNING_STALE_MS);
    await this.prisma.backup.updateMany({
      where: { status: 'RUNNING', startedAt: { lt: cutoff } },
      data: { status: 'FAILED', finishedAt: new Date(), error: 'Bị gián đoạn (máy chủ dừng giữa chừng)' },
    });
    if (await this.prisma.backup.findFirst({ where: { status: 'RUNNING' }, select: { id: true } })) {
      throw new ConflictException('Đang có một lượt sao lưu chạy, đợi xong rồi thử lại');
    }
    return this.prisma.backup.create({
      data: { status: 'RUNNING', trigger, triggeredBy: actorId ? BigInt(actorId) : null },
      include: { triggerer: { select: { fullName: true } } },
    });
  }

  private async freeKey(at: Date): Promise<string> {
    for (let n = 1; n < 100; n++) {
      const key = backupObjectKey(at, n);
      if (!(await this.prisma.backup.findUnique({ where: { objectKey: key }, select: { id: true } }))) return key;
    }
    throw new Error('Không đặt được tên bản sao lưu');
  }

  // pg_dump bằng spawn (không qua shell); mật khẩu qua biến PGPASSWORD, không nằm trong tham số dòng lệnh.
  private pgDump(outFile: string): Promise<void> {
    const { args, password } = pgDumpArgs(this.databaseUrl, outFile);
    return new Promise((resolve, reject) => {
      const child = spawn(this.pgDumpPath, args, { env: { ...process.env, PGPASSWORD: password }, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });
      let stderr = '';
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-2000);
      });
      child.on('error', (err) => reject(new Error(`Không chạy được pg_dump (${err.message}); kiểm tra PG_DUMP_PATH`)));
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(`pg_dump thoát với mã ${code}: ${stderr.trim().split('\n').pop() ?? ''}`));
      });
    });
  }

  private async confirmPassword(actor: AuthUser, password: string): Promise<void> {
    const { count } = await this.limits.peek('backup-password', actor.id);
    if (count >= PASSWORD_FAILURES_MAX) {
      throw new HttpException('Nhập sai mật khẩu quá nhiều lần, thử lại sau ít phút', HttpStatus.TOO_MANY_REQUESTS);
    }
    const me = await this.prisma.user.findUniqueOrThrow({ where: { id: BigInt(actor.id) }, select: { passwordHash: true } });
    if (!(await verifyPassword(password, me.passwordHash))) {
      await this.limits.increment('backup-password', actor.id, PASSWORD_WINDOW_SEC);
      throw new BadRequestException('Mật khẩu xác nhận không đúng');
    }
    await this.limits.reset('backup-password', actor.id);
  }
}

function parseId(id: string): bigint {
  if (!/^\d{1,18}$/.test(id)) throw new NotFoundException('Không tìm thấy bản sao lưu');
  return BigInt(id);
}

function toDto(row: BackupRow): BackupDto {
  return {
    id: row.id.toString(),
    status: row.status,
    trigger: row.trigger === 'manual' ? 'manual' : 'schedule',
    triggeredByName: row.triggerer?.fullName ?? null,
    startedAt: row.startedAt.toISOString(),
    finishedAt: row.finishedAt?.toISOString() ?? null,
    sizeBytes: row.sizeBytes === null ? null : Number(row.sizeBytes),
    error: row.error,
    deleted: !!row.deletedAt,
  };
}
