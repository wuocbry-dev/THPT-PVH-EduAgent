import { Injectable, Logger } from '@nestjs/common';
import { LIBRARY_HIDDEN_REASON_NAMES, type LibraryHiddenReason } from '@pvh/shared';
import { describeError } from '../../common/logging/log-format.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RevalidateService } from '../../infrastructure/revalidate/revalidate.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { contentMark, NotificationsService } from '../notifications/notifications.service.js';

// Bước 44 – tự ẩn tài liệu có vấn đề (link chết, tệp ở nguồn đổi, văn bản hết hiệu lực, đủ người báo): PUBLISHED → ARCHIVED
// có điều kiện, ghi lý do + thời điểm, báo người có library:manage (web + email loại library_flag), audit. KHÔNG xoá tệp hay
// bản ghi: người duyệt khôi phục (review restore) hoặc xoá tay.
@Injectable()
export class LibraryHideService {
  private readonly logger = new Logger(LibraryHideService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly revalidate: RevalidateService,
    private readonly notifications: NotificationsService,
  ) {}

  async hide(itemId: bigint, reason: LibraryHiddenReason, detail: Record<string, unknown> = {}): Promise<boolean> {
    const now = new Date();
    const { count } = await this.prisma.libraryItem.updateMany({
      where: { id: itemId, status: 'PUBLISHED' },
      data: { status: 'ARCHIVED', hiddenReason: reason, hiddenAt: now },
    });
    if (count !== 1) return false;
    const item = await this.prisma.libraryItem.findUniqueOrThrow({ where: { id: itemId }, select: { id: true, title: true, kind: true } });
    await this.audit.record({
      userId: null,
      channel: 'scheduler',
      action: 'library.auto_hide',
      targetType: 'library_item',
      targetId: item.id.toString(),
      params: { reason, kind: item.kind, ...detail },
      ok: true,
    });
    await this.revalidate.revalidate('library');
    try {
      const managers = await this.managers();
      await this.notifications.notify(
        managers.map((userId) => ({
          userId,
          title: 'Tài liệu thư viện tự ẩn',
          body: `"${item.title.slice(0, 120)}" đã tự ẩn: ${LIBRARY_HIDDEN_REASON_NAMES[reason]}. Kiểm tra rồi khôi phục hoặc xoá ở Kho tài liệu.`,
        })),
        'web',
        { category: 'library_flag', ref: { type: 'library_item', id: item.id }, mark: contentMark(reason, now.toISOString().slice(0, 10)) },
      );
    } catch (err) {
      this.logger.error(`Không báo được người duyệt về tài liệu #${itemId} tự ẩn: ${describeError(err)}`);
    }
    return true;
  }

  // Người có library:manage đang hoạt động (thủ thư, BGH).
  async managers(): Promise<bigint[]> {
    const rows = await this.prisma.user.findMany({
      where: { status: 'ACTIVE', roles: { some: { role: { permissions: { some: { permission: { code: 'library:manage' } } } } } } },
      select: { id: true },
    });
    return rows.map((r) => r.id);
  }
}
