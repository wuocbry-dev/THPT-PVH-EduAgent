import type { Prisma } from '../../generated/prisma/client.js';
import type { PrismaService } from './prisma.service.js';

// Các bảng lịch sử (phiên bản bài, bản cũ của thông báo, lịch sử điểm…) chỉ cho thêm: trigger trg_append_only chặn sửa và xoá.
// Khi xoá vĩnh viễn chính bản ghi gốc (bài, thông báo, ảnh) thì lịch sử của nó được xoá theo trong cùng giao dịch này.
export function withHistoryPurge<T>(prisma: Pick<PrismaService, '$transaction'>, work: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SET LOCAL thpt.allow_history_purge = 'on'`;
    return work(tx);
  });
}
