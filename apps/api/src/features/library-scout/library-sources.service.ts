import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import type { LibrarySourceDto } from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isForeignKeyViolation, isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { LibraryAllowedSource } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import type { SourceInput } from './dto/library-scout.dto.js';
import { hostMatches, normalizeDomain } from './source-rules.js';

// Bước 44 – danh sách nguồn được phép của trợ lý tìm tài liệu. Xem/sửa: library:manage (thủ thư, BGH). Audit chỉ tên miền.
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
      include: { _count: { select: { candidates: true } } },
    });
    return rows.map((r) => toDto(r, r._count.candidates));
  }

  // Nguồn đang bật (cho scout và hàm tải).
  enabled(): Promise<LibraryAllowedSource[]> {
    return this.prisma.libraryAllowedSource.findMany({ where: { enabled: true }, orderBy: { id: 'asc' } });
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
    const data = { ...input, domain, catalogUrls };
    try {
      const row = id
        ? await this.prisma.libraryAllowedSource.update({ where: { id: parseId(id) }, data })
        : await this.prisma.libraryAllowedSource.create({ data });
      await this.record(user, id ? 'library.source_update' : 'library.source_create', row, ip, { enabled: row.enabled, maxLevel: row.maxLevel });
      return toDto(row, 0);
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

function toDto(row: LibraryAllowedSource, candidates: number): LibrarySourceDto {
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
    updatedAt: row.updatedAt.toISOString(),
  };
}
