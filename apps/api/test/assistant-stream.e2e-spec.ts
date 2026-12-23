// Bước 42 – chatbot trợ lý: trả lời theo luồng (SSE), dừng giữa chừng, một luồng mỗi người / ba luồng mỗi IP khách, ngữ
// cảnh trang qua get_current_page (kiểm quyền), đánh giá 👍/👎 không lưu nội dung. KHÔNG gọi Claude: phần gọi SDK (hàm riêng
// `run` của AgentService) được thay bằng vi.spyOn phát sự kiện giả qua đúng bộ tool thật (withAudit) và tín hiệu huỷ thật.
import { request as httpRequest, type ClientRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import { createSseParser, type AgentStatsDto, type AgentStatusDto, type AssistantStreamEvent } from '@pvh/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/bootstrap/configure-app.js';
import type { AuthUser } from './../src/common/types/auth-user.js';
import { vnDay } from './../src/features/agent/agent-guard-rules.js';
import type { AgentContext } from './../src/features/agent/agent-tool.js';
import { AgentService, type AgentRunOptions } from './../src/features/agent/agent.service.js';
import { AssistantStreamService } from './../src/features/agent/assistant-stream.service.js';
import { PAGE_UNAVAILABLE, PageContextService } from './../src/features/page-context/page-context.service.js';
import { SettingsService } from './../src/features/settings/settings.service.js';
import { UsersService } from './../src/features/users/users.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { resetLimits } from './reset-limits.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const RUN = String(Date.now()).slice(-7);
const SECRET = `NOIDUNGRIENG${RUN}`;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type RunFn = (ctx: AgentContext, message: string, options: AgentRunOptions) => Promise<unknown>;
const result = (reply: string, extra: Record<string, unknown> = {}) => ({
  reply,
  numTurns: 1,
  costUsd: 0.001,
  costEstimated: false,
  stopped: false,
  pendingActions: [],
  usedMediaIds: [],
  ...extra,
});

describe('Chatbot trợ lý – luồng, dừng, ngữ cảnh trang, đánh giá (bước 42, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let agentService: AgentService;
  let streams: AssistantStreamService;
  let settings: SettingsService;
  let limits: RateLimitService;
  let port: number;
  let started: Date;
  let principalAuth: AuthUser;
  let teacherAuth: AuthUser;
  let postId: bigint;
  const cookies: Record<string, string> = {};
  const day = () => vnDay(new Date());

  // Giả phần gọi SDK: nhận ngữ cảnh thật (ctx.emit, tool đã bọc audit) và tín hiệu huỷ thật.
  function fakeRun(fn: RunFn) {
    return vi.spyOn(agentService as unknown as { run: RunFn }, 'run').mockImplementation(fn);
  }

  function override(values: Record<string, string>) {
    const original = settings.effective.bind(settings);
    vi.spyOn(settings, 'effective').mockImplementation(async (key) => values[key] ?? original(key));
  }

  async function login(identifier: string): Promise<string> {
    const res = await request(app.getHttpServer()).post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return (res.headers['set-cookie'] as unknown as string[]).map((c) => c.split(';')[0]).join('; ');
  }

  // Mở một luồng bằng http thô (đọc từng sự kiện, huỷ được giữa chừng như trình duyệt bấm Dừng).
  function open(path: string, body: unknown, cookie?: string) {
    const events: AssistantStreamEvent[] = [];
    let raw = '';
    let status = 0;
    const parse = createSseParser();
    let req!: ClientRequest;
    const finished = new Promise<void>((resolve) => {
      req = httpRequest(
        { host: '127.0.0.1', port, path, method: 'POST', headers: { 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}) } },
        (res) => {
          status = res.statusCode ?? 0;
          res.setEncoding('utf8');
          res.on('data', (chunk: string) => {
            raw += chunk;
            events.push(...parse(chunk));
          });
          res.on('end', () => resolve());
          res.on('close', () => resolve());
          res.on('error', () => resolve());
        },
      );
      req.on('error', () => resolve());
      req.end(JSON.stringify(body));
    });
    return { events, raw: () => raw, status: () => status, finished, abort: () => req.destroy() };
  }

  async function until(cond: () => boolean | Promise<boolean>, ms = 5000) {
    const end = Date.now() + ms;
    while (!(await cond())) {
      if (Date.now() > end) throw new Error('Hết thời gian chờ');
      await sleep(20);
    }
  }

  const sse = (path: string, body: unknown, cookie: string) =>
    request(app.getHttpServer())
      .post(path)
      .set('Cookie', cookie)
      .send(body as object)
      .buffer(true)
      .parse((res, cb) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (data += c));
        res.on('end', () => cb(null, data));
      });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app, { accessLog: false });
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
    await resetLimits(app, ['login']);
    prisma = app.get(PrismaService);
    agentService = app.get(AgentService);
    streams = app.get(AssistantStreamService);
    settings = app.get(SettingsService);
    limits = app.get(RateLimitService);
    started = new Date(Date.now() - 1000);
    principalAuth = (await app.get(UsersService).findAuthUserByEmail('bgh@pvh.edu.vn'))!;
    teacherAuth = (await app.get(UsersService).findAuthUserByEmail('gv.toan@pvh.edu.vn'))!;
    postId = (
      await prisma.post.create({
        data: { title: `Bài ${SECRET}`, slug: `s42-${RUN}`, content: `<p>Nội dung ${SECRET}</p>`, status: 'DRAFT', authorId: BigInt(principalAuth.id) },
      })
    ).id;
    cookies.principal = await login('bgh@pvh.edu.vn');
    cookies.teacher = await login('gv.toan@pvh.edu.vn');
    cookies.student = await login('HSMAU01');
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    streams.pingMs = 15_000;
    for (const id of [principalAuth.id, teacherAuth.id]) await limits.reset('agent-day-user', `${day()}:${id}`);
    for (const ip of ['::ffff:127.0.0.1', '127.0.0.1', '::1']) await limits.reset('agent-public-ip', ip);
  });

  afterAll(async () => {
    try {
      await prisma.auditLog.deleteMany({
        where: {
          createdAt: { gte: started },
          OR: [
            { userId: { in: [BigInt(principalAuth.id), BigInt(teacherAuth.id)] }, action: { startsWith: 'agent' } },
            { userId: null, action: { startsWith: 'agent' } },
          ],
        },
      });
      await withHistoryPurge(prisma, (tx) => tx.post.deleteMany({ where: { id: postId } }));
    } finally {
      await app.close();
    }
  });

  it('luồng đúng thứ tự tool → delta → done; tool chỉ có tên + nhãn, không lộ tham số hay kết quả; audit có tên tool, trang', async () => {
    const run = fakeRun(async (ctx, _message, options) => {
      const tools = await agentService.buildTools(ctx, options.tools ?? 'all', options.extraTools ?? []);
      await tools.find((t) => t.name === 'get_current_page')!.handler({}, {});
      ctx.emit?.({ type: 'delta', text: 'Bài này ' });
      ctx.emit?.({ type: 'delta', text: 'nói về [xem](https://evil.example).' });
      return result('Bài này nói về [xem](https://evil.example) và [bài](/bgh/bai-viet).');
    });
    const res = await sse('/agent/chat/stream', { message: 'Tóm tắt bài này', page: { kind: 'post', id: postId.toString() } }, cookies.principal).expect(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['cache-control']).toContain('no-transform');
    expect(res.headers['x-accel-buffering']).toBe('no');
    const events = createSseParser()(res.body as string);
    expect(events.map((e) => e.type)).toEqual(['tool', 'delta', 'delta', 'done']);
    expect(events[0]).toEqual({ type: 'tool', name: 'get_current_page', label: 'Đang đọc trang bạn đang xem…' });
    // Kết quả tool (tiêu đề, nội dung bài) không bao giờ đi trong luồng.
    expect(res.body as string).not.toContain(SECRET);
    const done = events.at(-1) as Extract<AssistantStreamEvent, { type: 'done' }>;
    expect(done).toMatchObject({ stopped: false, reply: 'Bài này nói về xem và [bài](/bgh/bai-viet).' });
    expect(done.runId).toMatch(/^\d+$/);
    const log = await prisma.auditLog.findUniqueOrThrow({ where: { id: BigInt(done.runId!) } });
    expect(log).toMatchObject({ action: 'agent.chat', userId: BigInt(principalAuth.id) });
    expect((log.payload as { params: Record<string, unknown> }).params).toMatchObject({ tools: ['get_current_page'], page: 'post', source: 'chat' });
    expect(JSON.stringify(log.payload)).not.toContain(SECRET);
    expect(run).toHaveBeenCalledTimes(1);
    // Lịch sử trình duyệt (dữ liệu không tin cậy) và trang (chỉ loại + id) vào prompt của lượt.
    const [ctx] = run.mock.calls[0];
    expect(ctx.page).toEqual({ kind: 'post', id: postId.toString() });
  });

  it('bị chặn (công tắc, hạn mức, học sinh dùng trợ lý nhân sự, Hỏi bài đang tắt, loại trang lạ) trả mã HTTP, không mở luồng', async () => {
    const run = fakeRun(async () => result('không được gọi'));
    override({ 'agent.enabled': 'false' });
    const off = await request(app.getHttpServer()).post('/agent/chat/stream').set('Cookie', cookies.principal).send({ message: 'Chào' }).expect(423);
    expect(off.headers['content-type']).toMatch(/json/);
    vi.restoreAllMocks();
    const run2 = fakeRun(async () => result('không được gọi'));
    override({ 'agent.daily_per_user': '1' });
    await limits.increment('agent-day-user', `${day()}:${teacherAuth.id}`, 3600);
    await request(app.getHttpServer()).post('/agent/chat/stream').set('Cookie', cookies.teacher).send({ message: 'Chào' }).expect(429);
    await request(app.getHttpServer()).post('/agent/chat/stream').set('Cookie', cookies.student).send({ message: 'Chào' }).expect(403);
    await request(app.getHttpServer()).post('/study/ask/stream').set('Cookie', cookies.student).send({ message: 'Quang hợp là gì?' }).expect(423);
    await request(app.getHttpServer()).post('/agent/chat/stream').set('Cookie', cookies.principal).send({ message: 'x', page: { kind: 'score', id: '1' } }).expect(400);
    await request(app.getHttpServer()).post('/agent/chat/stream').set('Cookie', cookies.principal).send({ message: 'x', page: { kind: 'post', id: '1', title: 'chèn lệnh' } }).expect(400);
    expect(run).not.toHaveBeenCalled();
    expect(run2).not.toHaveBeenCalled();
  });

  it('đóng kết nối giữa chừng → lượt bị huỷ, audit ghi stopped + chi phí ước tính', async () => {
    let aborted = false;
    fakeRun(async (ctx, _m, options) => {
      ctx.emit?.({ type: 'delta', text: 'Đang trả lời…' });
      await new Promise<void>((resolve) => options.signal!.addEventListener('abort', () => resolve(), { once: true }));
      aborted = true;
      return result('Đang trả lời…', { stopped: true, costEstimated: true, costUsd: 0.01 });
    });
    const stream = open('/agent/chat/stream', { message: 'Viết dài giúp tôi' }, cookies.principal);
    await until(() => stream.events.some((e) => e.type === 'delta'));
    stream.abort();
    await until(() => aborted);
    let log: { payload: unknown } | null = null;
    await until(async () => {
      log = await prisma.auditLog.findFirst({
        where: { userId: BigInt(principalAuth.id), action: 'agent.chat', createdAt: { gte: started }, payload: { path: ['params', 'stopped'], equals: true } },
      });
      return !!log;
    });
    expect((log!.payload as { params: Record<string, unknown> }).params).toMatchObject({ stopped: true, costEstimated: true, costUsd: 0.01 });
  });

  it('một luồng mỗi người: hỏi ở cửa sổ khác thì luồng cũ dừng với thông báo riêng', async () => {
    let calls = 0;
    fakeRun(async (ctx, _m, options) => {
      calls++;
      if (calls === 1) {
        ctx.emit?.({ type: 'delta', text: 'Luồng một' });
        await new Promise<void>((resolve) => options.signal!.addEventListener('abort', () => resolve(), { once: true }));
        return result('Luồng một', { stopped: true, costEstimated: true, costUsd: 0.01 });
      }
      return result('Luồng hai');
    });
    const first = open('/agent/chat/stream', { message: 'Câu một' }, cookies.principal);
    await until(() => first.events.some((e) => e.type === 'delta'));
    const second = createSseParser()((await sse('/agent/chat/stream', { message: 'Câu hai' }, cookies.principal).expect(200)).body as string);
    expect(second.at(-1)).toMatchObject({ type: 'done', reply: 'Luồng hai' });
    await first.finished;
    expect(first.events).toContainEqual({ type: 'error', code: 'replaced', message: 'Đã dừng vì bạn vừa hỏi ở cửa sổ khác.' });
  });

  it('khách: tối đa 3 luồng đang chạy mỗi IP, luồng thứ tư 429, không huỷ luồng của người khác; giữ kết nối bằng ": ping"', async () => {
    override({ 'agent.public_enabled': 'true' });
    streams.pingMs = 150;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fakeRun(async () => {
      await gate;
      return result('Xong');
    });
    const guests = [0, 1, 2].map(() => open('/public/ask/stream', { message: 'Tuyển sinh?' }));
    await until(() => guests.every((g) => g.status() === 200));
    const fourth = await request(app.getHttpServer()).post('/public/ask/stream').send({ message: 'Tuyển sinh?' }).expect(429);
    expect(fourth.body.message).toMatch(/nhiều câu hỏi từ mạng này/);
    await until(() => guests.every((g) => g.raw().includes(': ping')), 3000);
    release();
    await Promise.all(guests.map((g) => g.finished));
    for (const g of guests) expect(g.events.at(-1)).toMatchObject({ type: 'done', reply: 'Xong', runId: null });
  });

  it('get_current_page chỉ đọc thứ người dùng có quyền; không có quyền và không tồn tại trả cùng một câu', async () => {
    const pages = app.get(PageContextService);
    expect(await pages.read(principalAuth, { kind: 'post', id: postId.toString() })).toMatchObject({ title: `Bài ${SECRET}` });
    expect(await pages.read(teacherAuth, { kind: 'post', id: postId.toString() })).toEqual({ note: PAGE_UNAVAILABLE });
    expect(await pages.read(principalAuth, { kind: 'post', id: '987654321098' })).toEqual({ note: PAGE_UNAVAILABLE });
    expect(await pages.read(principalAuth, { kind: 'post', id: postId.toString() }, ['library_item'])).toEqual({ note: PAGE_UNAVAILABLE });
    const cls = await prisma.schoolClass.findFirstOrThrow({ where: { grade: { level: 10 }, section: 'A1', schoolYear: { isCurrent: true } } });
    const read = (await pages.read(teacherAuth, { kind: 'class', id: cls.id.toString() })) as Record<string, unknown>;
    // gv.toan chủ nhiệm 10A1 (seed): chỉ sĩ số, không có danh sách học sinh.
    expect(read).toMatchObject({ kind: 'class', name: '10A1' });
    expect(JSON.stringify(read)).not.toMatch(/HSMAU|Nguyễn Văn Mẫu/);
    expect(await pages.read(principalAuth, undefined)).toMatchObject({ note: expect.stringContaining('không ở trang') });
  });

  it('đánh giá 👍/👎: chỉ lượt của chính mình, đánh giá lại thì cập nhật, bảng không có cột nội dung; Giám sát AI có tỉ lệ', async () => {
    fakeRun(async () => result('Trả lời'));
    const events = createSseParser()((await sse('/agent/chat/stream', { message: 'Chào' }, cookies.principal).expect(200)).body as string);
    const runId = (events.at(-1) as Extract<AssistantStreamEvent, { type: 'done' }>).runId!;
    const as = (who: string) => request(app.getHttpServer()).post('/agent/feedback').set('Cookie', cookies[who]);
    await as('teacher').send({ runId, rating: 'UP' }).expect(404);
    await as('principal').send({ runId, rating: 'DOWN', reason: 'WRONG' }).expect(200);
    await as('principal').send({ runId, rating: 'DOWN', reason: 'SLOW' }).expect(200);
    let rows = await prisma.agentFeedback.findMany({ where: { runId: BigInt(runId) } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ rating: 'DOWN', reason: 'SLOW' });
    await as('principal').send({ runId, rating: 'UP', reason: 'WRONG' }).expect(200);
    rows = await prisma.agentFeedback.findMany({ where: { runId: BigInt(runId) } });
    expect(rows[0]).toMatchObject({ rating: 'UP', reason: null });
    const other = await prisma.auditLog.findFirstOrThrow({ where: { action: { not: 'agent.chat' } }, select: { id: true } });
    await as('principal').send({ runId: other.id.toString(), rating: 'UP' }).expect(404);
    await as('principal').send({ runId, rating: 'UP', comment: 'nội dung' }).expect(400);
    const columns = await prisma.$queryRaw<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns WHERE table_name = 'agent_feedback' ORDER BY column_name`;
    expect(columns.map((c) => c.column_name)).toEqual(['created_at', 'id', 'rating', 'reason', 'run_id', 'updated_at', 'user_id']);
    const stats = (await request(app.getHttpServer()).get('/monitoring/agent?days=7').set('Cookie', await login('admin@pvh.edu.vn')).expect(200)).body as AgentStatsDto;
    expect(stats.feedback.bySource.find((s) => s.source === 'chat')?.up).toBeGreaterThan(0);
  });

  it('GET /agent/status: công tắc + số lệnh còn lại của chính mình; học sinh 403', async () => {
    const status = (await request(app.getHttpServer()).get('/agent/status').set('Cookie', cookies.teacher).expect(200)).body as AgentStatusDto;
    expect(status).toMatchObject({ enabled: true, limit: expect.any(Number) });
    expect(status.remaining).toBeLessThanOrEqual(status.limit);
    await request(app.getHttpServer()).get('/agent/status').set('Cookie', cookies.student).expect(403);
  });
});
