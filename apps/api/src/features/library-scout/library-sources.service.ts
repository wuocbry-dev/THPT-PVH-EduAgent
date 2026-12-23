import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { SCOUT_SOURCE_FAIL_WARN, type LibrarySourceDto, type SourceHealthDto } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { LibraryAllowedSource } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import type { SourceInput } from './dto/library-scout.dto.js';
import type { SourceTally } from './scout-fetch.service.js';
import { hostMatches, normalizeDomain } from './source-rules.js';

// Bước 44 – danh sách nguồn được phép của trợ lý tìm tài liệu. Xem/sửa: library:manage (thủ thư, BGH). Audit chỉ tên miền.
// Nguồn kèm danh sách địa chỉ trang danh mục (bảng con library_source_catalog_urls).
export type SourceRow = LibraryAllowedSource & { catalogUrls: string[] };
const CATALOG = { catalogUrls: { select: { url: true }, orderBy: { url: 'asc' } } } as const;
const withCatalog = <T extends { catalogUrls: { url: string }[] }>(row: T) => ({ ...row, catalogUrls: row.catalogUrls.map((c) => c.url) });

@Injectable()
export class LibrarySourcesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
  ) {}

  async list(user: AuthUser): Promise<LibrarySourceDto[]> {
    assertPermission(user, 'library:manage');
    const rows = await this.prisma.libraryAllowedSource.findMany({
      orderBy: [{ enabled: 'desc' }, { name: 'asc' }],
      include: { ...CATALOG, _count: { select: { candidates: true } } },
    });
    const stats = await this.stats30d();
    return rows.map((r) => toDto(withCatalog(r), r._count.candidates, stats.get(r.id.toString())));
  }

  // Bước 45 – số đề xuất 30 ngày (không tính bị bỏ) và số đã duyệt/bị từ chối, theo nguồn.
  async stats30d(now = new Date()): Promise<Map<string, SourceStats>> {
    const groups = await this.prisma.libraryCandidate.groupBy({
      by: ['sourceId', 'status'],
      where: { createdAt: { gte: new Date(now.getTime() - 30 * DAY_MS) }, status: { not: 'DISCARDED' } },
      _count: { _all: true },
    });
    const out = new Map<string, SourceStats>();
    for (const g of groups) {
      const key = g.sourceId.toString();
      const s = out.get(key) ?? { proposals: 0, approved: 0, rejected: 0 };
      s.proposals += g._count._all;
      if (g.status === 'APPROVED') s.approved += g._count._all;
      if (g.status === 'REJECTED') s.rejected += g._count._all;
      out.set(key, s);
    }
    return out;
  }

  // Cho list_library_gaps: nguồn đang bật kèm sức khoẻ, để scout ưu tiên nguồn ít đề xuất và đang đọc được.
  async scoutStats() {
    const [rows, stats] = await Promise.all([this.enabled(), this.stats30d()]);
    return rows.map((r) => {
      const h = sourceHealth(r, stats.get(r.id.toString()));
      return {
        name: r.name,
        domain: r.domain,
        proposals30d: h.proposals30d,
        approvalRate30d: h.approvalRate30d,
        status: h.status,
        failStreak: h.failStreak,
        lastOkAt: h.lastOkAt,
      };
    });
  }

  // Ghi sức khoẻ MỘT lần cuối lượt từ bộ đếm của lượt: có lần đọc được → fail_streak = 0; chỉ toàn lỗi → cộng số lần lỗi.
  async recordHealth(tally: SourceTally, now = new Date()): Promise<{ used: number; failed: number; usedNames: string[] }> {
    let used = 0;
    let failed = 0;
    const usedNames: string[] = [];
    for (const e of tally.entries.values()) {
      if (e.ok === 0 && e.fail === 0) continue;
      const data =
        e.ok > 0
          ? { lastOkAt: now, failStreak: 0, ...(e.fail > 0 ? { lastFailAt: now, lastError: e.lastError } : {}) }
          : { lastFailAt: now, failStreak: { increment: e.fail }, lastError: e.lastError };
      if (e.ok > 0) {
        used++;
        usedNames.push(e.name);
      } else {
        failed++;
      }
      // Nguồn vừa bị xoá giữa lượt: bỏ qua.
      await this.prisma.libraryAllowedSource.updateMany({ where: { id: e.sourceId }, data });
    }
    return { used, failed, usedNames };
  }

  // Nguồn đang bật (cho scout và hàm tải).
  async enabled(): Promise<SourceRow[]> {
    return (await this.prisma.libraryAllowedSource.findMany({ where: { enabled: true }, include: CATALOG, orderBy: { id: 'asc' } })).map(withCatalog);
  }

  // Mọi nguồn (kể cả đang tắt): sourceFor báo đúng "nguồn đang tắt" thay vì "không có trong danh sách".
  all(): Promise<LibraryAllowedSource[]> {
    return this.prisma.libraryAllowedSource.findMany({ orderBy: { id: 'asc' } });
  }

  async save(user: AuthUser, id: string | null, input: SourceInput, ip?: string): Promise<LibrarySourceDto> {
    assertPermission(user, 'library:manage');
    const domain = normalizeDomain(input.domain);
    if (!domain) throw new BadRequestException('Tên miền không hợp lệ (ví dụ: moet.gov.vn – không có https://, không có đường dẫn)');
    const catalogUrls = [...new Set(input.catalogUrls.filter(Boolean))].map((raw) => {
      let url: URL;
      try {
        url = new URL(raw);
      } catch {
        throw new BadRequestException(`Trang danh mục không hợp lệ: ${raw.slice(0, 80)}`);
      }
      if (url.protocol !== 'https:' || url.username || url.password || (url.port && url.port !== '443') || !hostMatches(url.hostname, domain)) {
        throw new BadRequestException(`Trang danh mục phải là địa chỉ https thuộc ${domain}`);
      }
      url.hash = '';
      return url.toString();
    });
    const data = { ...input, domain };
    const urls = catalogUrls.map((url) => ({ url }));
    try {
      const row = id
        ? await this.prisma.libraryAllowedSource.update({ where: { id: parseId(id) }, data: { ...data, catalogUrls: { deleteMany: {}, create: urls } }, include: CATALOG })
        : await this.prisma.libraryAllowedSource.create({ data: { ...data, catalogUrls: { create: urls } }, include: CATALOG });
      await this.record(user, id ? 'library.source_update' : 'library.source_create', row, ip, { enabled: row.enabled, maxLevel: row.maxLevel });
      return toDto(withCatalog(row), 0, (await this.stats30d()).get(row.id.toString()));
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException('Tên miền này đã có trong danh sách nguồn');
      if ((err as { code?: string }).code === 'P2025') throw new NotFoundException('Không tìm thấy nguồn');
      throw err;
    }
  }

  async remove(user: AuthUser, id: string, ip?: string): Promise<void> {
    assertPermission(user, 'library:manage');
    const row = await this.prisma.libraryAllowedSource.findUnique({ where: { id: parseId(id) } });
    if (!row) throw new NotFoundException('Không tìm thấy nguồn');
    try {
      await this.prisma.libraryAllowedSource.delete({ where: { id: row.id } });
    } catch (err) {
      if (isForeignKeyViolation(err)) throw new ConflictException('Nguồn đã có đề xuất nên không xoá được; hãy tắt nguồn thay vì xoá');
      throw err;
    }
    await this.record(user, 'library.source_delete', row, ip, {});
  }

  private record(user: AuthUser, action: string, row: LibraryAllowedSource, ip: string | undefined, extra: Record<string, unknown>) {
    return this.audit.record({
      userId: user.id,
      channel: 'web',
      action,
      targetType: 'library_source',
      targetId: row.id.toString(),
      params: { domain: row.domain, ...extra },
      ok: true,
      ip,
    });
  }
}

const DAY_MS = 24 * 3600 * 1000;

export interface SourceStats {
  proposals: number;
  approved: number;
  rejected: number;
}

// Trạng thái: còn lỗi liên tiếp → Đang lỗi; từng đọc được → Đọc được; chưa lượt nào chạm tới → Chưa dùng.
export function sourceHealth(
  row: Pick<LibraryAllowedSource, 'lastOkAt' | 'lastFailAt' | 'failStreak' | 'lastError'>,
  stats: SourceStats | undefined,
): SourceHealthDto {
  const decided = (stats?.approved ?? 0) + (stats?.rejected ?? 0);
  return {
    status: row.failStreak > 0 ? 'FAILING' : row.lastOkAt ? 'OK' : row.lastFailAt ? 'FAILING' : 'UNUSED',
    lastOkAt: row.lastOkAt?.toISOString() ?? null,
    lastFailAt: row.lastFailAt?.toISOString() ?? null,
    failStreak: row.failStreak,
    lastError: row.lastError,
    warning: row.failStreak >= SCOUT_SOURCE_FAIL_WARN,
    proposals30d: stats?.proposals ?? 0,
    approvalRate30d: decided > 0 ? Math.round(((stats?.approved ?? 0) / decided) * 100) / 100 : null,
  };
}

function toDto(row: SourceRow, candidates: number, stats: SourceStats | undefined): LibrarySourceDto {
  return {
    id: row.id.toString(),
    domain: row.domain,
    name: row.name,
    kind: row.kind,
    maxLevel: row.maxLevel,
    license: row.license,
    catalogUrls: row.catalogUrls,
    enabled: row.enabled,
    note: row.note,
    candidates,
    health: sourceHealth(row, stats),
    updatedAt: row.updatedAt.toISOString(),
  };
}
