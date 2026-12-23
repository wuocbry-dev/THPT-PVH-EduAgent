import { Prisma } from '../../generated/prisma/client.js';

// Lịch sử điểm (score_history) và rèn luyện (conduct_history) do trigger CSDL tự ghi trong cùng giao dịch với thay đổi. Trước khi
// ghi điểm/rèn luyện, đặt người thay đổi, nguồn, người duyệt, lý do cho giao dịch này; hết giao dịch thì tự mất.
export interface ChangeContext {
  userId: bigint | string;
  scoreSource?: 'GRID' | 'EXCEL' | 'EXEMPT' | 'ADJUST';
  conductSource?: 'GRID' | 'REOPEN';
  approvedBy?: bigint | string | null;
  reason?: string | null;
}

export async function setChangeContext(tx: Prisma.TransactionClient, ctx: ChangeContext): Promise<void> {
  await tx.$queryRaw(Prisma.sql`
    SELECT set_config('thpt.user_id', ${ctx.userId.toString()}, true),
           set_config('thpt.score_source', ${ctx.scoreSource ?? 'GRID'}, true),
           set_config('thpt.conduct_source', ${ctx.conductSource ?? 'GRID'}, true),
           set_config('thpt.approved_by', ${ctx.approvedBy?.toString() ?? ''}, true),
           set_config('thpt.reason', ${ctx.reason ?? ''}, true)`);
}
