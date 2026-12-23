// Bước 46 – trợ lý thư viện: ngân sách/model riêng, dừng êm khi hết ngân sách hoặc hết vòng, ghi đúng chi phí cả khi lỗi,
// đọc trang theo đoạn + trần đọc, lịch chạy tự động. Không gọi Claude thật: thay AgentService.run (pha gọi Claude) bằng hàm
// giả gọi thẳng tool rồi trả kết quả hoặc ném AgentRunError có chi phí, để đi đúng đường chat → execute → afterChat.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { ROLE_PERMISSIONS, type ScoutRequestResultDto, type ScoutRequestStatusDto } from '@pvh/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/bootstrap/configure-app.js';
import type { AuthUser } from './../src/common/types/auth-user.js';
import { AgentRunError } from './../src/features/agent/agent-run-settings.js';
import type { AgentTool } from './../src/features/agent/agent-tool.js';
import type { AgentRunOptions } from './../src/features/agent/agent.service.js';
import { AgentService } from './../src/features/agent/agent.service.js';
import { LibraryScoutTools } from './../src/features/library-scout/library-scout.tools.js';
import { LibraryScoutService } from './../src/features/library-scout/library-scout.service.js';
import { newScoutRun } from './../src/features/library-scout/scout-proposals.service.js';
import { SCOUT_REQUEST_COUNTER, requestCounterKey } from './../src/features/library-scout/scout-runs.service.js';
import { vnDayMark } from './../src/features/notifications/notifications.service.js';
import { SettingsService } from './../src/features/settings/settings.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { makePdf } from './fixtures/make-documents.js';
import { resetLimits } from './reset-limits.js';
import { hasLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const RUN = String(Date.now()).slice(-7);
const A_DOMAIN = `boa${RUN}.localhost`;
const B_DOMAIN = `sob${RUN}.localhost`;
// Câu nằm SAU 6.000 ký tự đầu của trang dài (máy chủ phải kiểm trích dẫn trên toàn văn).
const TAIL = `Cau cuoi cua trang dai ${RUN} chi co trong phan sau cua trang nguon`;

type ToolResult = { content: { text: string }[]; isError?: boolean };
type Script = (tools: AgentTool[], opts: AgentRunOptions) => Promise<{ costUsd: number; turns: number } | AgentRunError>;

const docPdf = (name: string) =>
  makePdf([
    [`Tai lieu ${name} ${RUN}`, 'Noi dung chinh cua tai lieu danh cho hoc sinh trung hoc pho thong'],
    ['Phan hai gom cac cau hoi on tap va bai tap van dung cho hoc sinh'],
  ]);
const POINTS = [
  { text: 'Nội dung chính cho học sinh THPT', page: 1, quote: 'Noi dung chinh cua tai lieu danh cho hoc sinh' },
  { text: 'Câu hỏi ôn tập và bài tập vận dụng', page: 2, quote: 'cac cau hoi on tap va bai tap van dung' },
];

describe('Ngân sách và đọc gọn của trợ lý thư viện (bước 46, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let settings: SettingsService;
  let limits: RateLimitService;
  let scout: LibraryScoutService;
  let librarian: ReturnType<typeof request.agent>;
  let librarianId = '';
  let server: Server;
  let port = 0;
  const started = new Date(Date.now() - 1000);
  const sourceIds: bigint[] = [];
  const hits: string[] = [];
  const calls: AgentRunOptions[] = [];
  let script: Script = async () => ({ costUsd: 0, turns: 1 });

  const url = (domain: string, path: string) => `https://${domain}:${port}${path}`;
  const day = () => vnDayMark();
  const micro = async (name: string) => (await limits.peek(name, day())).count;

  // Công tắc bật + cấu hình riêng; AgentService.run (gọi Claude) thay bằng `script`.
  function setup(values: Record<string, string> = {}) {
    vi.restoreAllMocks();
    const all: Record<string, string> = {
      'library.scout_enabled': 'true',
      'library.scout_daily_max': '10',
      'agent.library_scout_daily_cost_usd': '5',
      'agent.enabled': 'true',
      ...values,
    };
    const original = settings.effective.bind(settings);
    vi.spyOn(settings, 'effective').mockImplementation(async (key) => all[key] ?? original(key));
    const agent = app.get(AgentService) as unknown as { run: (...args: unknown[]) => Promise<unknown>; buildTools: AgentService['buildTools'] };
    vi.spyOn(agent, 'run').mockImplementation(async (...args: unknown[]) => {
      const [ctx, , opts] = args as [Parameters<AgentService['buildTools']>[0], string, AgentRunOptions];
      calls.push(opts);
      const tools = await agent.buildTools(ctx, opts.tools ?? 'all', opts.extraTools ?? []);
      const out = await script(tools, opts);
      if (out instanceof AgentRunError) throw out;
      return { reply: 'Xong.', numTurns: out.turns, costUsd: out.costUsd, costEstimated: false, stopped: false, pendingActions: [], usedMediaIds: [] };
    });
  }

  async function call(tools: AgentTool[], name: string, args: unknown) {
    const tool = tools.find((t) => t.name === name || t.name.endsWith(`__${name}`))!;
    const res = (await tool.handler(args, {})) as ToolResult;
    return JSON.parse(res.content[0].text) as Record<string, unknown>;
  }

  const proposal = (domain: string, name: string, over: Record<string, unknown> = {}) => ({
    level: 'FILE',
    pageUrl: url(domain, `/trang/${name}`),
    fileUrl: url(domain, `/files/${name}.pdf`),
    title: `Tài liệu ${name} ${RUN}`,
    type: 'LEARNING',
    audience: 'ALL',
    license: 'Học liệu công bố công khai',
    points: POINTS,
    ageScore: 90,
    ageReason: 'Phù hợp học sinh THPT',
    ...over,
  });

  async function waitRun(runId: string) {
    for (let i = 0; i < 100; i++) {
      const row = await prisma.libraryScoutRun.findUniqueOrThrow({ where: { id: BigInt(runId) }, include: { grade: true, candidates: true } });
      if (row.status !== 'QUEUED' && row.status !== 'RUNNING') return { ...row, proposed: row.candidates.filter((c) => c.status !== 'DISCARDED').length };
      await new Promise((r) => setTimeout(r, 100));
    }
    throw new Error('Lượt tìm chưa xong');
  }

  const used = async () => (await limits.peek(SCOUT_REQUEST_COUNTER, requestCounterKey(librarianId, day()))).count;

  async function resetCounters() {
    for (const name of ['library-scout-day', 'library-scout-manual-day', 'agent-cost-library']) await limits.reset(name, day());
    await limits.reset(SCOUT_REQUEST_COUNTER, requestCounterKey(librarianId, day()));
  }

  beforeAll(async () => {
    server = createServer((req, res) => {
      const host = String(req.headers.host ?? '').split(':')[0];
      const path = (req.url ?? '/').split('?')[0];
      hits.push(`${host}${path}`);
      if (![A_DOMAIN, B_DOMAIN].includes(host)) return res.writeHead(404).end();
      if (path === '/dai') {
        const filler = Array.from({ length: 400 }, (_, i) => `Doan mo dau so ${i} cua trang.`).join(' ');
        return res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(`<html><body><p>Mo dau trang dai ${RUN} gioi thieu hoc lieu mo</p><p>${filler}</p><p>${TAIL}</p></body></html>`);
      }
      const page = /^\/trang\/([\w-]+)$/.exec(path);
      if (page) {
        return res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end(`<html><head><title>${page[1]}</title></head><body><p>Trang mo ta ${page[1]} ${RUN}</p><a href="/files/${page[1]}.pdf">Tai</a><a href="/trang/khac">Khac</a><a href="https://${B_DOMAIN}:${port}/trang/b">Nguon khac</a></body></html>`);
      }
      const file = /^\/files\/([\w-]+)\.pdf$/.exec(path);
      if (file) return res.writeHead(200, { 'content-type': 'application/pdf' }).end(docPdf(file[1]));
      res.writeHead(404).end();
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    port = (server.address() as AddressInfo).port;

    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app, { accessLog: false });
    await app.init();
    await resetLimits(app, ['login']);
    prisma = app.get(PrismaService);
    settings = app.get(SettingsService);
    limits = app.get(RateLimitService);
    scout = app.get(LibraryScoutService);
    for (const domain of [A_DOMAIN, B_DOMAIN]) {
      const s = await prisma.libraryAllowedSource.create({
        data: { domain, name: `Nguồn ${domain}`, kind: 'GOVERNMENT', maxLevel: 'FILE', license: 'Nguồn thử của e2e bước 46' },
      });
      sourceIds.push(s.id);
    }
    await prisma.libraryAllowedSource.updateMany({ where: { id: { notIn: sourceIds } }, data: { enabled: false } });
    librarian = request.agent(app.getHttpServer());
    await librarian.post('/auth/login').send({ identifier: 'thuthu@pvh.edu.vn', password: PASSWORD }).expect(200);
    librarianId = (await prisma.user.findFirstOrThrow({ where: { emails: hasLogin('thuthu@pvh.edu.vn') } })).id.toString();
    await resetCounters();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await prisma.libraryCandidate.deleteMany({ where: { sourceId: { in: sourceIds } } });
    await prisma.libraryScoutRun.deleteMany({ where: { createdAt: { gte: started } } });
    await prisma.libraryAllowedSource.deleteMany({ where: { id: { in: sourceIds } } });
    await prisma.libraryAllowedSource.updateMany({ data: { enabled: true } });
    await prisma.notification.deleteMany({ where: { createdAt: { gte: started }, category: { in: ['library_candidates', 'library_flag'] } } });
    await resetCounters();
    await limits.reset('agent-cost', day());
    await app.close();
    await new Promise<void>((done) => server.close(() => done()));
  });

  afterEach(async () => {
    script = async () => ({ costUsd: 0, turns: 1 });
    await prisma.libraryScoutRun.updateMany({ where: { status: { in: ['QUEUED', 'RUNNING'] } }, data: { status: 'FAILED', finishedAt: new Date() } });
    await limits.reset('library-scout-manual-day', day());
  });

  describe('dừng êm và ghi đúng chi phí', () => {
    it('hết ngân sách sau 1 đề xuất → DONE (BUDGET), giữ đề xuất, báo người duyệt, lưu chi phí, bộ đếm tăng đúng; chạy bằng model/ngân sách riêng', async () => {
      setup();
      const costBefore = await micro('agent-cost-library');
      script = async (tools) => {
        await call(tools, 'propose_candidate', proposal(A_DOMAIN, 'mot'));
        return new AgentRunError('error_max_budget_usd', 0.8, 12);
      };
      const res = (await librarian.post('/library/scout/requests').send({ count: 2 }).expect(202)).body as ScoutRequestResultDto;
      const run = await waitRun(res.runId);
      expect(run).toMatchObject({ status: 'DONE', endKind: 'BUDGET', proposed: 1, turns: 12, model: scout.model });
      expect(Number(run.costUsd)).toBe(0.8);
      expect(run.reason).toMatch(/^Dừng vì hết ngân sách lượt \(1,00 USD\) – đã đề xuất 1/);
      expect(await prisma.libraryCandidate.count({ where: { runId: run.id, status: 'PENDING' } })).toBe(1);
      // Thông báo gửi ngay sau khi lượt chuyển sang DONE nên có thể tới chậm một nhịp.
      const reviewers = () => prisma.notification.count({ where: { createdAt: { gte: started }, category: 'library_candidates', refType: 'library_scout' } });
      await vi.waitFor(async () => expect(await reviewers()).toBeGreaterThan(0), { timeout: 5000, interval: 50 });
      expect((await micro('agent-cost-library')) - costBefore).toBe(800_000);
      // Model, trần mỗi lượt riêng của trợ lý thư viện (không phải AGENT_MAX_BUDGET_USD của chat).
      const opts = calls[calls.length - 1];
      expect(opts.model).toBe(scout.model);
      expect(opts.maxBudgetUsd).toBe(1);
      expect(opts.maxTurns).toBe(30);
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'agent.chat', createdAt: { gte: started } }, orderBy: { id: 'desc' } });
      expect((audit.payload as { ok: boolean; params: Record<string, unknown> }).params).toMatchObject({ source: 'library_scout', costUsd: 0.8, subtype: 'error_max_budget_usd' });
      expect((audit.payload as { ok: boolean }).ok).toBe(false);
    });

    it('hết số vòng khi chưa có đề xuất → FAILED (TURNS), hoàn lượt bấm', async () => {
      setup();
      script = async () => new AgentRunError('error_max_turns', 0.3, 30);
      const before = await used();
      const res = (await librarian.post('/library/scout/requests').send({ count: 1 }).expect(202)).body as ScoutRequestResultDto;
      const run = await waitRun(res.runId);
      expect(run).toMatchObject({ status: 'FAILED', endKind: 'TURNS', proposed: 0, turns: 30 });
      expect(run.reason).toMatch(/Dừng vì hết số vòng \(30\) trước khi tìm được tài liệu phù hợp/);
      expect(await used()).toBe(before);
    });

    it('lượt chat của nhân sự lỗi có chi phí cũng được cộng vào bộ đếm nhân sự (audit ghi subtype)', async () => {
      setup();
      script = async () => new AgentRunError('error_max_budget_usd', 0.25, 4);
      const teacher = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin('gv.toan@pvh.edu.vn') } });
      const user: AuthUser = { id: teacher.id.toString(), email: 'gv.toan@pvh.edu.vn', fullName: teacher.fullName, roles: ['TEACHER'], permissions: [...ROLE_PERMISSIONS.TEACHER], mustChangePassword: false };
      const before = await micro('agent-cost');
      await expect(app.get(AgentService).chat({ user, channel: 'web' }, 'Tóm tắt việc của tôi')).rejects.toBeInstanceOf(AgentRunError);
      expect((await micro('agent-cost')) - before).toBe(250_000);
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'agent.chat', userId: teacher.id }, orderBy: { id: 'desc' } });
      expect(audit.payload).toMatchObject({ ok: false, params: { costUsd: 0.25, subtype: 'error_max_budget_usd' } });
    });
  });

  describe('ngân sách tối thiểu và lịch tự động', () => {
    it('còn dưới 0,05 USD trong ngày → bấm tay 429 (không tạo lượt, không trừ lượt bấm), lượt tự động SKIPPED; trạng thái báo ngân sách', async () => {
      setup({ 'agent.library_scout_daily_cost_usd': '0.5' });
      await limits.reset('agent-cost-library', day());
      await limits.increment('agent-cost-library', day(), 3600, 480_000);
      const status = (await librarian.get('/library/scout/requests/status').expect(200)).body as ScoutRequestStatusDto;
      expect(status.budget).toMatchObject({ runMaxUsd: 0.02, dailyCapUsd: 0.5, minRunUsd: 0.05 });
      expect(status.budget.spentTodayUsd).toBeCloseTo(0.48);
      const runsBefore = await prisma.libraryScoutRun.count();
      const before = await used();
      const res = await librarian.post('/library/scout/requests').send({ count: 1 }).expect(429);
      expect(String(res.body.message)).toMatch(/gần hết ngân sách hôm nay của trợ lý thư viện/);
      expect(await prisma.libraryScoutRun.count()).toBe(runsBefore);
      expect(await used()).toBe(before);
      expect(await scout.run()).toEqual({ ran: false, reason: 'Đã dùng gần hết ngân sách hôm nay của trợ lý thư viện' });
      expect(await prisma.libraryScoutRun.findFirstOrThrow({ where: { trigger: 'AUTO' }, orderBy: { id: 'desc' } })).toMatchObject({ status: 'SKIPPED' });
      await limits.reset('agent-cost-library', day());
    });

    it('lịch off → job tự động không tạo lượt, bấm tay vẫn chạy; twice_weekly chỉ chạy thứ Hai, thứ Năm', async () => {
      setup({ 'library.scout_auto_schedule': 'off' });
      const before = await prisma.libraryScoutRun.count();
      expect(await scout.run()).toEqual({ ran: false, reason: 'Hôm nay không có lượt tự động theo lịch' });
      expect(await prisma.libraryScoutRun.count()).toBe(before);
      const res = (await librarian.post('/library/scout/requests').send({ count: 1 }).expect(202)).body as ScoutRequestResultDto;
      expect((await waitRun(res.runId)).status).toBe('DONE');
      const status = (await librarian.get('/library/scout/requests/status').expect(200)).body as ScoutRequestStatusDto;
      expect(status.autoSchedule.schedule).toBe('off');

      setup({ 'library.scout_auto_schedule': 'twice_weekly' });
      const count = await prisma.libraryScoutRun.count();
      expect(await scout.run({ now: new Date('2026-11-16T19:30:00Z') })).toMatchObject({ ran: false }); // thứ Ba giờ VN
      expect(await prisma.libraryScoutRun.count()).toBe(count);
      expect(await scout.run({ now: new Date('2026-11-15T19:30:00Z') })).toEqual({ ran: true, proposed: 0, discarded: 0 }); // thứ Hai
      expect(await prisma.libraryScoutRun.findFirstOrThrow({ where: { trigger: 'AUTO' }, orderBy: { id: 'desc' } })).toMatchObject({ status: 'DONE', endKind: 'COMPLETED' });
    });
  });

  describe('đọc gọn', () => {
    it('đọc theo đoạn 6.000 ký tự; liên kết chỉ link tệp + cùng nguồn, tệp trước; đọc tiếp không tải lại', async () => {
      const state = newScoutRun({ limit: 5 });
      const tools = app.get(LibraryScoutTools).buildTools(state);
      const first = await call(tools, 'fetch_source_page', { url: url(A_DOMAIN, '/dai') });
      expect(first).toMatchObject({ offset: 0, nextOffset: 6000, progress: { pagesRead: 1, pagesMax: 20, proposed: 0, proposeLimit: 5 } });
      expect(Number(first.totalChars)).toBeGreaterThan(6000);
      expect(String(first.data)).not.toContain(TAIL);
      const hitsBefore = hits.length;
      const next = await call(tools, 'fetch_source_page', { url: url(A_DOMAIN, '/dai'), offset: Number(first.totalChars) - 200 });
      expect(String(next.data)).toContain(TAIL);
      expect(next.links).toEqual([]);
      expect(hits.length).toBe(hitsBefore); // từ bộ nhớ đệm của lượt
      expect(state.fetches.total).toBe(1);

      const page = await call(tools, 'fetch_source_page', { url: url(A_DOMAIN, '/trang/lk') });
      const links = page.links as { url: string; file: boolean }[];
      expect(links[0]).toMatchObject({ url: url(A_DOMAIN, '/files/lk.pdf'), file: true });
      expect(links.map((l) => l.url)).toContain(url(A_DOMAIN, '/trang/khac'));
      expect(links.some((l) => l.url.includes(B_DOMAIN))).toBe(false); // trang thường của nguồn khác bị bỏ
    });

    it('kiểm trích dẫn dùng TOÀN VĂN: câu nằm ngoài 6.000 ký tự đầu vẫn hợp lệ, không tải lại trang', async () => {
      setup();
      const state = newScoutRun({ limit: 5 });
      const tools = app.get(LibraryScoutTools).buildTools(state);
      await call(tools, 'fetch_source_page', { url: url(A_DOMAIN, '/dai') });
      const hitsBefore = hits.length;
      const result = await call(tools, 'propose_candidate', {
        ...proposal(A_DOMAIN, 'dai', { level: 'LINK', pageUrl: url(A_DOMAIN, '/dai'), fileUrl: undefined, title: `Trang dài ${RUN}` }),
        points: [
          { text: 'Mở đầu', quote: `Mo dau trang dai ${RUN} gioi thieu hoc lieu mo` },
          { text: 'Câu cuối', quote: TAIL },
        ],
      });
      expect(result).toMatchObject({ ok: true, status: 'PENDING', validPoints: 2, progress: { proposed: 1 } });
      expect(hits.length).toBe(hitsBefore);
    });

    it('trần đọc: 8 trang mỗi nguồn, 20 trang mỗi lượt → LIMIT', async () => {
      const state = newScoutRun({ limit: 5 });
      const tools = app.get(LibraryScoutTools).buildTools(state);
      for (let i = 0; i < 8; i++) expect((await call(tools, 'fetch_source_page', { url: url(A_DOMAIN, `/trang/p${i}`) })).progress).toMatchObject({ pagesRead: i + 1 });
      const ninth = await call(tools, 'fetch_source_page', { url: url(A_DOMAIN, '/trang/p8') });
      expect(ninth).toMatchObject({ status: 'LIMIT' });
      expect(String(ninth.reason)).toMatch(/Đã đọc đủ 8 trang của Nguồn/);
      // Đọc lại trang đã có (đoạn khác) vẫn được, không tính thêm.
      expect((await call(tools, 'fetch_source_page', { url: url(A_DOMAIN, '/trang/p0'), offset: 10 })).status).toBeUndefined();
      state.fetches.total = 20;
      const over = await call(tools, 'fetch_source_page', { url: url(B_DOMAIN, '/trang/b1') });
      expect(over).toMatchObject({ status: 'LIMIT' });
      expect(String(over.reason)).toMatch(/Đã đọc đủ 20 trang của lượt này/);
    });

    it('list_library_gaps chỉ trả dữ liệu ở lần gọi đầu', async () => {
      const tools = app.get(LibraryScoutTools).buildTools(newScoutRun({ limit: 5 }));
      expect(Array.isArray((await call(tools, 'list_library_gaps', {})).sourceStats)).toBe(true);
      expect(String((await call(tools, 'list_library_gaps', {})).note)).toMatch(/không gọi lại/);
    });
  });
});
