import { BadRequestException, Injectable, Logger, NotFoundException, type OnApplicationBootstrap, type OnModuleDestroy } from '@nestjs/common';
import { STUDY_SEARCH_RESULTS, type LibraryIndexStatus } from '@pvh/shared';
import { Worker, type Job } from 'bullmq';
import { assertPermission } from '../../common/guards/permission.js';
import { describeError } from '../../common/logging/log-format.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { DocumentTextError, readPdfPages } from '../../common/utils/document-text.js';
import { parseId } from '../../common/utils/parse-id.js';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { JOB_LIBRARY_INDEX, LIBRARY_INDEX_QUEUE } from '../../infrastructure/queue/queue.constants.js';
import { QueueService } from '../../infrastructure/queue/queue.service.js';
import { PrivateStorageService } from '../../infrastructure/storage/private-storage.service.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { publishedWhere, type LibraryViewer } from './library-audience.js';
import { chunkPages, joinChunks, searchTerms } from './library-chunks.js';

const PDF = 'application/pdf';
// Sách giáo khoa dài: giới hạn lớn hơn tài liệu gửi kèm trò chuyện (bước 39), nhưng vẫn có trần thời gian/bộ nhớ.
export const INDEX_LIMITS = { timeoutMs: 120_000, maxPages: 600, maxChars: 2_000_000, memoryMb: 512 };
const INSERT_BATCH = 500;

export interface LibraryPassage {
  itemId: string;
  title: string;
  page: number | null;
  path: string;
  text: string;
}

// Bước 41 – chỉ mục chữ của tài liệu PDF trong Thư viện số (cho Trợ lý học tập của học sinh và nháp câu hỏi trắc nghiệm).
// - Lập chỉ mục khi tài liệu được đăng / hiện lại / thay tệp lúc đang đăng (hàng đợi `library-index`, concurrency 1), đọc PDF
//   trong worker thread có hạn thời gian; bản scan (không có lớp chữ) → SCANNED. Khởi động thì quét bù.
// - Tìm kiếm LUÔN lọc tài liệu bằng publishedWhere(viewer) trước rồi mới tìm trong các đoạn của đúng các tài liệu đó, nên
//   ngừng đăng hay đổi đối tượng có hiệu lực ngay, không cần lập chỉ mục lại.
@Injectable()
export class LibraryIndexService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(LibraryIndexService.name);
  private worker?: Worker;
  private readonly running = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly files: PrivateStorageService,
    private readonly queue: QueueService,
    private readonly audit: AuditLogService,
  ) {}

  onApplicationBootstrap(): void {
    const connection = this.queue.workerConnection();
    if (connection) {
      this.worker = new Worker(LIBRARY_INDEX_QUEUE, (job) => this.handle(job), { connection, prefix: this.queue.prefix, concurrency: 1 });
      this.worker.on('error', (err) => this.logger.error(`Worker ${LIBRARY_INDEX_QUEUE}: ${describeError(err)}`));
    }
    void this.backfill().catch((err) => this.logger.error(`Không quét bù được chỉ mục thư viện: ${describeError(err)}`));
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
  }

  private handle(job: Job): Promise<unknown> {
    if (job.name !== JOB_LIBRARY_INDEX) return Promise.resolve(null);
    return this.run(String((job.data as { itemId: string }).itemId));
  }

  // Tài liệu PDF đã đăng chưa có chỉ mục, hoặc đang dở (máy chủ tắt giữa chừng).
  private async backfill(): Promise<void> {
    const rows = await this.prisma.libraryItem.findMany({
      where: { status: 'PUBLISHED', kind: 'PDF', fileId: { not: null }, indexStatus: { in: ['NONE', 'PENDING'] } },
      select: { id: true },
    });
    for (const row of rows) await this.schedule(row.id);
  }

  // Đặt PENDING và xếp hàng (trùng mã job thì BullMQ bỏ qua; lần đang chạy tự chạy lại nếu tệp đổi giữa chừng).
  async schedule(itemId: bigint): Promise<void> {
    const { count } = await this.prisma.libraryItem.updateMany({
      where: { id: itemId, kind: 'PDF', fileId: { not: null } },
      data: { indexStatus: 'PENDING' },
    });
    if (count === 0) return;
    const queued = await this.queue.enqueue(LIBRARY_INDEX_QUEUE, JOB_LIBRARY_INDEX, { itemId: itemId.toString() }, `index-${itemId}`);
    if (!queued) void this.run(itemId.toString()).catch((err) => this.logger.error(`Lập chỉ mục tài liệu #${itemId} lỗi: ${describeError(err)}`));
  }

  // Lập chỉ mục một tài liệu: đọc PDF, chia đoạn, thay toàn bộ đoạn cũ trong MỘT giao dịch (chỉ khi tệp vẫn là tệp đã đọc).
  async run(id: string): Promise<LibraryIndexStatus> {
    if (this.running.has(id)) return 'PENDING';
    this.running.add(id);
    try {
      const itemId = parseId(id);
      for (let attempt = 0; attempt < 3; attempt++) {
        const item = await this.prisma.libraryItem.findUnique({
          where: { id: itemId },
          select: { kind: true, file: { select: { id: true, key: true, mimeType: true, size: true } } },
        });
        if (!item) return 'NONE';
        if (item.kind !== 'PDF' || !item.file || item.file.mimeType !== PDF) {
          await this.prisma.$transaction([
            this.prisma.libraryItemChunk.deleteMany({ where: { libraryItemId: itemId } }),
            this.prisma.libraryItem.update({ where: { id: itemId }, data: { indexStatus: 'NONE', indexedAt: null, indexPages: null } }),
          ]);
          return 'NONE';
        }
        const { status, chunks, pages } = await this.extract(item.file.key, Number(item.file.size), id);
        const saved = await this.prisma.$transaction(
          async (tx) => {
            const { count } = await tx.libraryItem.updateMany({
              where: { id: itemId, fileId: item.file!.id },
              data: { indexStatus: status, indexedAt: new Date(), indexPages: pages },
            });
            if (count === 0) return false;
            await tx.libraryItemChunk.deleteMany({ where: { libraryItemId: itemId } });
            for (let i = 0; i < chunks.length; i += INSERT_BATCH) {
              await tx.libraryItemChunk.createMany({
                data: chunks.slice(i, i + INSERT_BATCH).map((c) => ({
                  libraryItemId: itemId,
                  seq: c.seq,
                  page: c.page,
                  overlapChars: c.overlapChars,
                  text: c.text,
                })),
              });
            }
            return true;
          },
          { timeout: 60_000 },
        );
        if (saved) return status;
      }
      return 'PENDING';
    } finally {
      this.running.delete(id);
    }
  }

  private async extract(key: string, size: number, id: string) {
    try {
      const buffer = await this.files.readHead(key, size);
      if (!buffer || buffer.length !== size) throw new DocumentTextError('unreadable');
      const pdf = await readPdfPages(buffer, INDEX_LIMITS);
      return { status: 'READY' as const, chunks: chunkPages(pdf.pages), pages: pdf.pages.length };
    } catch (err) {
      const scanned = err instanceof DocumentTextError && err.code === 'scanned';
      if (!scanned) this.logger.warn(`Không đọc được chữ của tài liệu #${id}: ${describeError(err)}`);
      return { status: scanned ? ('SCANNED' as const) : ('FAILED' as const), chunks: [], pages: null };
    }
  }

  // Thủ thư/BGH bấm "Lập chỉ mục lại" (tệp lỗi, hoặc muốn đọc lại sau khi sửa lỗi hệ thống).
  async reindex(user: AuthUser, id: string, ip?: string): Promise<{ indexStatus: LibraryIndexStatus }> {
    assertPermission(user, 'library:manage');
    const item = await this.prisma.libraryItem.findUnique({ where: { id: parseId(id) }, select: { id: true, title: true, kind: true, fileId: true } });
    if (!item) throw new NotFoundException('Không tìm thấy tài liệu');
    if (item.kind !== 'PDF' || !item.fileId) throw new BadRequestException('Chỉ lập chỉ mục được tài liệu PDF đã có tệp');
    await this.schedule(item.id);
    await this.audit.record({
      userId: user.id,
      channel: 'web',
      action: 'library.reindex',
      targetType: 'library_item',
      targetId: item.id.toString(),
      params: { title: item.title },
      ok: true,
      ip,
    });
    const after = await this.prisma.libraryItem.findUniqueOrThrow({ where: { id: item.id }, select: { indexStatus: true } });
    return { indexStatus: after.indexStatus };
  }

  // Tìm đoạn văn trong các tài liệu NGƯỜI XEM ĐƯỢC ĐỌC (publishedWhere trước, chỉ PDF đã lập chỉ mục). Xếp hạng theo số cụm
  // từ khớp (khớp nguyên âm tiết), cặp âm tiết nặng hơn âm tiết đơn; câu hỏi có cặp âm tiết thì đoạn chỉ khớp một âm tiết bị bỏ.
  async search(viewer: LibraryViewer, query: string, limit = STUDY_SEARCH_RESULTS): Promise<LibraryPassage[]> {
    const terms = searchTerms(query);
    if (terms.length === 0) return [];
    const items = await this.prisma.libraryItem.findMany({
      where: { AND: [publishedWhere(viewer), { kind: 'PDF', indexStatus: 'READY' }] },
      select: { id: true, title: true, slug: true },
    });
    if (items.length === 0) return [];
    const minScore = terms.some((t) => t.weight > 1) ? 2 : 1;
    const score = Prisma.join(
      terms.map((t) => Prisma.sql`CASE WHEN (' ' || plain || ' ') LIKE ${`% ${t.term} %`} THEN ${t.weight}::int ELSE 0 END`),
      ' + ',
    );
    // Lọc trước bằng chỉ mục (từng âm tiết), rồi chấm trên chữ đã bỏ dấu và chỉ còn a–z/số (cùng cách tách với searchTerms).
    const syllables = [...new Set(terms.flatMap((t) => t.term.split(' ')))];
    const anyTerm = Prisma.join(
      syllables.map((s) => Prisma.sql`f_unaccent(content) LIKE ${`%${s}%`}`),
      ' OR ',
    );
    const rows = await this.prisma.$queryRaw<{ library_item_id: bigint; page: number | null; text: string; score: number }[]>`
      SELECT library_item_id, page, text, score FROM (
        SELECT item_id AS library_item_id, page, content AS text, seq, (${score}) AS score
        FROM library_item_chunks
        CROSS JOIN LATERAL (SELECT trim(regexp_replace(f_unaccent(content), '[^a-z0-9]+', ' ', 'g')) AS plain) x
        WHERE item_id IN (${Prisma.join(items.map((i) => i.id))}) AND (${anyTerm})
      ) ranked
      WHERE score >= ${minScore}
      ORDER BY score DESC, library_item_id ASC, seq ASC
      LIMIT ${limit}`;
    const byId = new Map(items.map((i) => [i.id, i]));
    return rows.map((r) => {
      const item = byId.get(r.library_item_id)!;
      return { itemId: item.id.toString(), title: item.title, page: r.page, path: `/thu-vien/tai-lieu/${item.slug}`, text: r.text };
    });
  }

  // Chữ của một khoảng trang (nháp câu hỏi trắc nghiệm). Người gọi đã kiểm người dùng được đọc tài liệu.
  async pagesText(itemId: bigint, from: number, to: number, maxChars: number): Promise<{ text: string; truncated: boolean }> {
    const chunks = await this.prisma.libraryItemChunk.findMany({
      where: { libraryItemId: itemId, page: { gte: from, lte: to } },
      orderBy: { seq: 'asc' },
      select: { page: true, text: true, overlapChars: true },
    });
    const pages = new Map<number, typeof chunks>();
    for (const c of chunks) pages.set(c.page ?? 0, [...(pages.get(c.page ?? 0) ?? []), c]);
    const text = [...pages.entries()].map(([page, list]) => `[Trang ${page}]\n${joinChunks(list)}`).join('\n\n');
    return { text: text.slice(0, maxChars), truncated: text.length > maxChars };
  }
}
