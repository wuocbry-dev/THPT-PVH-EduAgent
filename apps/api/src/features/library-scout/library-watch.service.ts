import { Injectable, Logger } from '@nestjs/common';
import { describeError } from '../../common/logging/log-format.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { LibraryHideService } from '../library/library-hide.service.js';
import { ScoutFetchService } from './scout-fetch.service.js';
import { deadLinkStep } from './scout-rules.js';

const BATCH = 200;

// Bước 44 – theo dõi tài liệu đã đăng có nguồn ngoài (mỗi tuần, hàng đợi library-scout), CHỈ bằng code:
//   - link nguồn trả 404/410 hai lần liên tiếp cách nhau ≥ 24 giờ → tự ẩn (DEAD_LINK); lỗi mạng/5xx không kết luận;
//   - tài liệu có tệp: tệp ở nguồn đổi băm → tự ẩn (SOURCE_CHANGED).
// Văn bản chỉ đạo hết hiệu lực do trợ lý đọc lại trang nguồn mỗi tháng (report_superseded, code kiểm câu trích).
// Tự ẩn không xoá tệp hay bản ghi; người duyệt khôi phục hoặc xoá tay.
@Injectable()
export class LibraryWatchService {
  private readonly logger = new Logger(LibraryWatchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly fetcher: ScoutFetchService,
    private readonly hide: LibraryHideService,
  ) {}

  async run(now = new Date()): Promise<{ checked: number; hidden: number }> {
    let checked = 0;
    let hidden = 0;
    let cursor: bigint | undefined;
    for (;;) {
      const rows = await this.prisma.libraryItem.findMany({
        where: { status: 'PUBLISHED', OR: [{ sourceUrl: { not: null } }, { externalUrl: { not: null } }], ...(cursor ? { id: { gt: cursor } } : {}) },
        select: { id: true, kind: true, sourceUrl: true, externalUrl: true, sourceSha256: true, linkFailCount: true, linkFailedAt: true },
        orderBy: { id: 'asc' },
        take: BATCH,
      });
      if (rows.length === 0) break;
      cursor = rows[rows.length - 1].id;
      for (const row of rows) {
        const url = row.sourceUrl ?? row.externalUrl;
        if (!url) continue;
        try {
          checked++;
          if (await this.checkOne(row, url, now)) hidden++;
        } catch (err) {
          this.logger.warn(`Không kiểm được nguồn của tài liệu #${row.id}: ${describeError(err)}`);
        }
      }
    }
    return { checked, hidden };
  }

  private async checkOne(
    row: { id: bigint; kind: string; sourceSha256: string | null; linkFailCount: number; linkFailedAt: Date | null },
    url: string,
    now: Date,
  ): Promise<boolean> {
    const probe = await this.fetcher.probe(url);
    const step = deadLinkStep({ failCount: row.linkFailCount, failedAt: row.linkFailedAt }, probe.status, now);
    await this.prisma.libraryItem.update({
      where: { id: row.id },
      data: { linkFailCount: step.failCount, linkFailedAt: step.failedAt, ...(probe.status === 200 ? { sourceCheckedAt: now } : {}) },
    });
    if (step.hide) return this.hide.hide(row.id, 'DEAD_LINK', { status: probe.status });
    if (row.kind !== 'LINK' && row.sourceSha256 && probe.status === 200 && probe.sha256 && probe.sha256 !== row.sourceSha256) {
      return this.hide.hide(row.id, 'SOURCE_CHANGED', {});
    }
    return false;
  }
}
