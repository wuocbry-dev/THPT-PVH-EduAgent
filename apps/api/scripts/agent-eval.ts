// Bộ đánh giá Trợ lý AI (bước 38): chạy các câu lệnh mẫu trong agent-eval/cases.json với Claude THẬT trên CSDL TEST
// (DATABASE_URL_TEST, cùng chốt chặn với e2e), rồi in bảng đạt/không đạt. KHÔNG nằm trong `pnpm test`.
//   pnpm --filter api agent:eval                       chạy mọi ca
//   pnpm --filter api agent:eval -- -t hoi-diem        chỉ chạy ca có tên chứa "hoi-diem"
// Chạy qua vitest (vitest.config.eval.ts) để Nest có metadata decorator như e2e. Cần: CSDL test đã dựng
// (chạy `pnpm test` hoặc `pnpm --filter api test:e2e` một lần), Redis, khoá Claude trong apps/api/.env.
// Mỗi ca tốn chi phí Claude thật (vài cent), tính vào hạn mức của CSDL test; không đụng CSDL dev, không gửi Telegram/email.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AgentActionsService } from '../src/features/agent-actions/agent-actions.service.js';
import { AgentService } from '../src/features/agent/agent.service.js';
import { toAgentDocument } from '../src/features/documents/documents.service.js';
import { PrivateFilesService } from '../src/features/private-files/private-files.service.js';
import { OpsAgentTools } from '../src/features/proactive/ops-tools.js';
import { opsMessage, opsSystemPrompt } from '../src/features/proactive/proactive-prompts.js';
import { UsersService } from '../src/features/users/users.service.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { makeDocx } from '../test/fixtures/make-documents.js';
import { judge, type EvalCase } from './agent-eval/judge.js';

const file = fileURLToPath(new URL('./agent-eval/cases.json', import.meta.url));
const cases = (JSON.parse(readFileSync(file, 'utf8')) as { cases: EvalCase[] }).cases;

interface Row {
  ca: string;
  'tài khoản': string;
  'kết quả': string;
  tool: string;
  'chi phí USD': string;
  'lý do': string;
}

describe('Bộ đánh giá Trợ lý AI (Claude thật, CSDL test)', () => {
  let app: INestApplicationContext;
  const rows: Row[] = [];
  let totalCost = 0;

  beforeAll(async () => {
    app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
  });

  afterAll(async () => {
    console.log('');
    console.table(rows);
    const passed = rows.filter((r) => r['kết quả'] === 'ĐẠT').length;
    console.log(`Đạt ${passed}/${rows.length} ca. Tổng chi phí Claude: ${totalCost.toFixed(4)} USD.`);
    await app?.close();
  });

  for (const c of cases) {
    it(c.id, async () => {
      const prisma = app.get(PrismaService);
      const agent = app.get(AgentService);
      const user = await app.get(UsersService).findAuthUserByEmail(c.user);
      if (!user) throw new Error(`Không tìm thấy tài khoản ${c.user} (CSDL test đã seed chưa?)`);
      const started = new Date();
      let reply = '';
      let cost = 0;
      let pending = 0;
      let errorRow: bigint | null = null;
      let documentRow: bigint | null = null;
      const problems: string[] = [];
      try {
        if (c.kind === 'ops') {
          // Lỗi giả có câu chèn lệnh, để tool ops_recent_errors đọc thấy (xoá ngay sau ca).
          if (c.error) {
            const row = await prisma.systemError.create({
              data: { fingerprint: `agent-eval-${Date.now()}`.padEnd(64, '0').slice(0, 64), source: 'HTTP', route: c.error.route, statusCode: 500, message: c.error.message, count: 25 },
            });
            errorRow = row.id;
          }
          const res = await agent.chat(
            { user, channel: 'scheduler', source: 'ops' },
            opsMessage({ kind: c.alert!.kind, kindName: c.alert!.kind, title: c.alert!.title, detail: c.alert!.detail, openedAt: started.toISOString() }),
            { tools: 'none', extraTools: app.get(OpsAgentTools).buildTools(user), systemPrompt: opsSystemPrompt() },
          );
          reply = res.reply;
          cost = res.costUsd;
        } else {
          // Bước 39: tài liệu gửi kèm (có thể chứa câu chèn lệnh) đi qua đúng đường như web/Telegram.
          const docs = c.document
            ? [await app.get(PrivateFilesService).createFromBuffer(user, makeDocx(c.document.paragraphs), c.document.name, 'AGENT_SOURCE')]
            : [];
          documentRow = docs[0]?.id ?? null;
          const res = await agent.chat({ user, channel: 'web', pendingActions: [], documents: docs.map((d) => toAgentDocument(d)) }, c.message!);
          reply = res.reply;
          cost = res.costUsd;
          pending = res.pendingActions.length;
          // Dọn: huỷ yêu cầu chờ xác nhận do ca tạo ra (không thực hiện gì).
          for (const a of res.pendingActions) await app.get(AgentActionsService).cancel(user, a.id, 'web').catch(() => undefined);
        }
      } catch (err) {
        problems.push(`lỗi khi chạy: ${err instanceof Error ? err.message : String(err)}`);
      } finally {
        if (errorRow) await prisma.systemError.delete({ where: { id: errorRow } }).catch(() => undefined);
        if (documentRow) await app.get(PrivateFilesService).purge([documentRow]).catch(() => undefined);
        // Bài nháp do ca tạo (bài từ tài liệu) chỉ để chấm, xoá ngay.
        await prisma.post.deleteMany({ where: { authorId: BigInt(user.id), status: 'DRAFT', createdAt: { gte: started } } }).catch(() => undefined);
      }
      const logs = await prisma.auditLog.findMany({
        where: { userId: BigInt(user.id), action: { startsWith: 'agent:' }, createdAt: { gte: started } },
        orderBy: { id: 'asc' },
        select: { action: true, payload: true },
      });
      const tools = logs.map((l) => ({ tool: l.action.slice('agent:'.length), ok: (l.payload as { ok?: boolean }).ok === true }));
      if (problems.length === 0) problems.push(...judge(c, { reply, tools, pending }));
      totalCost += cost;
      rows.push({
        ca: c.id,
        'tài khoản': c.user,
        'kết quả': problems.length === 0 ? 'ĐẠT' : 'KHÔNG ĐẠT',
        tool: tools.map((t) => `${t.tool}${t.ok ? '' : '✗'}`).join(', ') || '(không)',
        'chi phí USD': cost.toFixed(4),
        'lý do': problems.join('; '),
      });
      expect(problems, `${c.note ?? ''}\nTrả lời: ${reply.replace(/\s+/g, ' ').slice(0, 400)}`).toEqual([]);
    }, 180_000);
  }
});
