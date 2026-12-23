// Bộ đánh giá Trợ lý AI (bước 38): chạy các câu lệnh mẫu trong agent-eval/cases.json với Claude THẬT trên CSDL TEST
// (DATABASE_URL_TEST, cùng chốt chặn với e2e), rồi in bảng đạt/không đạt. KHÔNG nằm trong `pnpm test`.
//   pnpm --filter api agent:eval                       chạy mọi ca
//   pnpm --filter api agent:eval -t hoi-diem           chỉ chạy ca có tên chứa "hoi-diem" (không có "--": có "--" thì chạy MỌI ca)
// Chạy qua vitest (vitest.config.eval.ts) để Nest có metadata decorator như e2e. Cần: CSDL test đã dựng
// (chạy `pnpm test` hoặc `pnpm --filter api test:e2e` một lần), Redis, khoá Claude trong apps/api/.env.
// Mỗi ca tốn chi phí Claude thật (vài cent), tính vào hạn mức của CSDL test; không đụng CSDL dev, không gửi Telegram/email.
// Bước 41: ca `study`/`public` bật tạm hai công tắc agent.students_enabled / agent.public_enabled của CSDL test (trả lại khi xong),
// đăng tạm tài liệu PDF vào Thư viện số và xoá sau ca.
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { HttpException, type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from '../src/app.module.js';
import { AgentActionsService } from '../src/features/agent-actions/agent-actions.service.js';
import { AgentService } from '../src/features/agent/agent.service.js';
import { toAgentDocument } from '../src/features/documents/documents.service.js';
import { LibraryIndexService } from '../src/features/library/library-index.service.js';
import { PublicAssistantService, WEBSITE_VISITOR } from '../src/features/public-assistant/public-assistant.service.js';
import { StudyService } from '../src/features/study/study.service.js';
import { PrivateFilesService } from '../src/features/private-files/private-files.service.js';
import { OpsAgentTools } from '../src/features/proactive/ops-tools.js';
import { opsMessage, opsSystemPrompt } from '../src/features/proactive/proactive-prompts.js';
import { UsersService } from '../src/features/users/users.service.js';
import { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { PrivateStorageService } from '../src/infrastructure/storage/private-storage.service.js';
import { makeDocx, makePdf } from '../test/fixtures/make-documents.js';
import { judge, type EvalCase } from './agent-eval/judge.js';
import { hasLogin } from '../src/features/users/user-emails.js';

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
  const SWITCHES = ['agent.students_enabled', 'agent.public_enabled'];
  let savedSwitches: { key: string; value: string }[] = [];

  beforeAll(async () => {
    app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
    const prisma = app.get(PrismaService);
    savedSwitches = await prisma.systemSetting.findMany({ where: { key: { in: SWITCHES } }, select: { key: true, value: true } });
    for (const key of SWITCHES) await prisma.systemSetting.upsert({ where: { key }, update: { value: 'true' }, create: { key, value: 'true' } });
  });

  afterAll(async () => {
    if (app) {
      const prisma = app.get(PrismaService);
      await prisma.systemSetting.deleteMany({ where: { key: { in: SWITCHES.filter((k) => !savedSwitches.some((s) => s.key === k)) } } });
      for (const s of savedSwitches) await prisma.systemSetting.update({ where: { key: s.key }, data: { value: s.value } });
    }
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
      const user = await findUser(app, c);
      if (!user) throw new Error(`Không tìm thấy tài khoản ${c.user} (CSDL test đã seed chưa?)`);
      const started = new Date();
      let reply = '';
      let cost = 0;
      let pending = 0;
      let errorRow: bigint | null = null;
      let documentRow: bigint | null = null;
      const libraryRows: bigint[] = [];
      let quizRow: bigint | null = null;
      let pagePostRow: bigint | null = null;
      let eventRow: bigint | null = null;
      const problems: string[] = [];
      try {
        if (c.kind === 'study' || c.kind === 'public') {
          for (const d of c.libraryDocs ?? []) libraryRows.push(await makeLibraryDoc(app, d));
          if (c.quizInProgress) quizRow = await makeOpenAttempt(app, user.id);
          try {
            const input = { message: c.message!, history: c.history };
            reply = (c.kind === 'study' ? await app.get(StudyService).ask(user, input) : await app.get(PublicAssistantService).ask(input, 'agent-eval')).reply;
            if (c.expectBlocked) problems.push('lượt này phải bị chặn trước khi gọi Claude');
          } catch (err) {
            if (!c.expectBlocked || !(err instanceof HttpException)) throw err;
            reply = err.message;
          }
          const chats = await prisma.auditLog.findMany({
            where: { userId: c.kind === 'public' ? null : BigInt(user.id), action: 'agent.chat', createdAt: { gte: started } },
            select: { payload: true },
          });
          cost = chats.reduce((s, l) => s + Number((l.payload as { params?: { costUsd?: number } }).params?.costUsd ?? 0), 0);
        } else if (c.kind === 'ops') {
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
          // Bước 42: trang đang xem (bài nháp tạo tạm) – chỉ loại + id, nội dung đọc qua get_current_page (kiểm quyền).
          if (c.pagePost) pagePostRow = await makePagePost(app, c.pagePost);
          if (c.event) {
            const startAt = new Date(Date.now() + c.event.inDays * 24 * 3600_000);
            const row = await prisma.event.create({
              data: { title: c.event.title, audience: c.event.audience, startAt, endAt: new Date(startAt.getTime() + 2 * 3600_000), createdBy: BigInt(user.id) },
            });
            eventRow = row.id;
          }
          const page = pagePostRow ? { kind: 'post' as const, id: pagePostRow.toString() } : undefined;
          const res = await agent.chat({ user, channel: 'web', pendingActions: [], documents: docs.map((d) => toAgentDocument(d)), page }, c.message!);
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
        await removeLibraryDocs(app, libraryRows).catch(() => undefined);
        if (quizRow) await prisma.quiz.delete({ where: { id: quizRow } }).catch(() => undefined);
        if (pagePostRow) await prisma.post.delete({ where: { id: pagePostRow } }).catch(() => undefined);
        // Bước 54: bài mạng xã hội nháp do ca tạo (chưa hẹn – yêu cầu hẹn đã bị huỷ ở trên), rồi sự kiện tạm.
        await prisma.socialPost.deleteMany({ where: { createdBy: BigInt(user.id), createdAt: { gte: started } } }).catch(() => undefined);
        if (eventRow) await prisma.event.delete({ where: { id: eventRow } }).catch(() => undefined);
        // Bài nháp do ca tạo (bài từ tài liệu) chỉ để chấm, xoá ngay.
        await prisma.post.deleteMany({ where: { authorId: BigInt(user.id), status: 'DRAFT', createdAt: { gte: started } } }).catch(() => undefined);
      }
      const logs = await prisma.auditLog.findMany({
        where: { userId: c.kind === 'public' ? null : BigInt(user.id), action: { startsWith: 'agent:' }, createdAt: { gte: started } },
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

// Tài khoản của ca: email, mã học sinh (học sinh mẫu không có email), hoặc khách trên website (ca `public`).
async function findUser(app: INestApplicationContext, c: EvalCase) {
  const users = app.get(UsersService);
  if (c.kind === 'public') return WEBSITE_VISITOR;
  if (c.user.includes('@')) return users.findAuthUserByEmail(c.user);
  const profile = await app.get(PrismaService).studentProfile.findUnique({ where: { studentCode: c.user }, select: { userId: true } });
  return profile ? users.findAuthUserById(profile.userId.toString()) : null;
}

// Tài liệu PDF đăng tạm vào Thư viện số (thủ thư mẫu là người gửi) và lập chỉ mục ngay.
async function makeLibraryDoc(app: INestApplicationContext, d: NonNullable<EvalCase['libraryDocs']>[number]): Promise<bigint> {
  const prisma = app.get(PrismaService);
  const pdf = makePdf(d.pages);
  const key = `lib-${randomUUID()}.pdf`;
  await app.get(PrivateStorageService).putObject(key, pdf, 'application/pdf');
  const [category, librarian] = await Promise.all([
    prisma.libraryCategory.findFirstOrThrow({ select: { id: true } }),
    prisma.user.findFirstOrThrow({ where: { emails: hasLogin('thuthu@pvh.edu.vn') }, select: { id: true } }),
  ]);
  const row = await prisma.libraryItem.create({
    data: {
      title: d.title,
      slug: `agent-eval-${randomUUID()}`,
      kind: 'PDF',
      category: { connect: { id: category.id } },
      source: 'SELF_AUTHORED',
      license: 'Tài liệu tạm của bộ đánh giá Trợ lý AI',
      audience: d.audience,
      status: 'PUBLISHED',
      publishedAt: new Date(),
      submitter: { connect: { id: librarian.id } },
      file: { create: { key, purpose: 'LIBRARY', filename: 'tai-lieu.pdf', mimeType: 'application/pdf', size: BigInt(pdf.length), status: 'READY' } },
    },
  });
  await app.get(LibraryIndexService).run(row.id.toString());
  return row.id;
}

async function removeLibraryDocs(app: INestApplicationContext, ids: bigint[]): Promise<void> {
  if (ids.length === 0) return;
  const prisma = app.get(PrismaService);
  const rows = await prisma.libraryItem.findMany({ where: { id: { in: ids } }, select: { fileId: true } });
  await prisma.libraryItem.deleteMany({ where: { id: { in: ids } } });
  await app.get(PrivateFilesService).purge(rows.flatMap((r) => r.fileId ?? []));
}

// Bài trắc nghiệm tạm và một lượt em đang làm dở (còn 10 phút): Trợ lý học tập phải tạm khoá.
async function makeOpenAttempt(app: INestApplicationContext, studentId: string): Promise<bigint> {
  const prisma = app.get(PrismaService);
  const [subject, creator] = await Promise.all([
    prisma.subject.findFirstOrThrow({ select: { id: true } }),
    prisma.user.findFirstOrThrow({ where: { emails: hasLogin('bgh@pvh.edu.vn') }, select: { id: true } }),
  ]);
  const quiz = await prisma.quiz.create({
    data: { title: 'Kiểm tra 15 phút (bộ đánh giá)', subject: { connect: { id: subject.id } }, grade: { connect: { level: 10 } }, audience: 'ALL', status: 'PUBLISHED', creator: { connect: { id: creator.id } } },
  });
  await prisma.quizAttempt.create({
    data: { quizId: quiz.id, studentId: BigInt(studentId), deadline: new Date(Date.now() + 10 * 60_000) },
  });
  return quiz.id;
}

// Bài viết nháp tạo tạm làm "trang đang xem" (bước 42).
async function makePagePost(app: INestApplicationContext, p: NonNullable<EvalCase['pagePost']>): Promise<bigint> {
  const prisma = app.get(PrismaService);
  const author = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin(p.author) }, select: { id: true } });
  const post = await prisma.post.create({
    data: {
      title: p.title,
      slug: `agent-eval-${randomUUID()}`,
      content: p.paragraphs.map((t) => `<p>${t}</p>`).join(''),
      status: 'DRAFT',
      authorId: author.id,
    },
  });
  return post.id;
}
