// Bước 44 – trợ lý tìm tài liệu cho Thư viện số. Không gọi Claude thật, không ra Internet: "nguồn" là máy chủ giả ở 127.0.0.1
// (tên miền *.localhost, chỉ được phép nhờ LIBRARY_FETCH_TEST_LOOPBACK của vitest.config.e2e.ts); tool của scout gọi thẳng.
// Dữ liệu test mang hậu tố RUN và được dọn khi xong.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import type { AgentChatResponse, LibraryCandidateDto, LibraryCandidateListDto, LibraryItemDto, LibraryListDto } from '@pvh/shared';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/bootstrap/configure-app.js';
import { AgentGuardService } from './../src/features/agent/agent-guard.service.js';
import type { AgentRunOptions } from './../src/features/agent/agent.service.js';
import { AgentService } from './../src/features/agent/agent.service.js';
import { LibraryIndexService } from './../src/features/library/library-index.service.js';
import { LibraryCandidatesService } from './../src/features/library-scout/library-candidates.service.js';
import { LibraryScoutService } from './../src/features/library-scout/library-scout.service.js';
import { LibraryScoutTools } from './../src/features/library-scout/library-scout.tools.js';
import { LibraryWatchService } from './../src/features/library-scout/library-watch.service.js';
import { newScoutRun, type ScoutRun } from './../src/features/library-scout/scout-proposals.service.js';
import { SettingsService } from './../src/features/settings/settings.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { makePdf } from './fixtures/make-documents.js';
import { resetLimits } from './reset-limits.js';
import { hasLogin } from '../src/features/users/user-emails.js';
import { PrivateStorageService } from '../src/infrastructure/storage/private-storage.service.js';

const PASSWORD = 'Pvh@2026';
const RUN = String(Date.now()).slice(-7);
const FILE_DOMAIN = `bo${RUN}.localhost`;
const LINK_DOMAIN = `sgk${RUN}.localhost`;

type Agent = ReturnType<typeof request.agent>;
type ToolResult = { content: { text: string }[]; isError?: boolean };

const examPdf = (variant = '') =>
  makePdf([
    [`De thi tot nghiep THPT nam 2025 mon Toan ${RUN}${variant}`, 'Thoi gian lam bai 90 phut khong ke thoi gian phat de cua thi sinh'],
    ['Cau 1 Tim khoang dong bien cua ham so da cho trong de', 'Cau 2 Tinh tich phan cua ham so tu 0 den 1'],
  ]);
const answerPdf = makePdf([[`Dap an chinh thuc mon Toan ${RUN}`, 'Cau 1 dap an B Cau 2 dap an C']]);

describe('Trợ lý tìm tài liệu (bước 44, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let settings: SettingsService;
  let scoutTools: LibraryScoutTools;
  let librarian: Agent;
  let principal: Agent;
  let teacher: Agent;
  let editor: Agent;
  let admin: Agent;
  let server: Server;
  let port = 0;
  let categoryId: string;
  let examBody = examPdf();
  const pageStatus: Record<string, number> = {};
  const started = new Date(Date.now() - 1000);
  const sourceIds: bigint[] = [];
  const extraItemIds: bigint[] = [];

  const url = (domain: string, path: string) => `https://${domain}:${port}${path}`;
  const http = () => request(app.getHttpServer());

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  function override(values: Record<string, string>) {
    vi.restoreAllMocks();
    const original = settings.effective.bind(settings);
    vi.spyOn(settings, 'effective').mockImplementation(async (key) => values[key] ?? original(key));
  }

  const run = (): ScoutRun => newScoutRun({ limit: 5 });
  async function callTool(name: string, args: unknown, state: ScoutRun = run()) {
    const tool = scoutTools.buildTools(state).find((t) => t.name === name)!;
    const res = (await tool.handler(args, {})) as ToolResult;
    return { raw: res, json: JSON.parse(res.content[0].text) as Record<string, unknown> };
  }

  const examProposal = (over: Record<string, unknown> = {}) => ({
    level: 'FILE',
    pageUrl: url(FILE_DOMAIN, '/de-thi'),
    fileUrl: url(FILE_DOMAIN, '/files/de-toan.pdf'),
    answerUrl: url(FILE_DOMAIN, '/files/dap-an-toan.pdf'),
    title: `Đề thi tốt nghiệp THPT 2025 môn Toán ${RUN}`,
    publisher: 'Bộ Giáo dục và Đào tạo',
    publishYear: 2025,
    type: 'EXAM',
    subject: 'toán',
    gradeLevel: 12,
    audience: 'GRADE',
    gradeLevels: [12],
    license: 'Đề thi chính thức công bố công khai',
    points: [
      { text: 'Đề thi môn Toán, làm bài 90 phút', page: 1, quote: 'lam bai 90 phut khong ke thoi gian phat de' },
      { text: 'Câu 1 về tính đơn điệu của hàm số', page: 2, quote: 'Tim khoang dong bien cua ham so da cho' },
    ],
    ageScore: 95,
    ageReason: 'Đề thi chính thức cho học sinh lớp 12',
    examName: 'Tốt nghiệp THPT',
    examYear: 2025,
    ...over,
  });

  beforeAll(async () => {
    server = createServer((req, res) => {
      const host = String(req.headers.host ?? '').split(':')[0];
      const path = (req.url ?? '/').split('?')[0];
      if (pageStatus[path]) return res.writeHead(pageStatus[path]).end();
      if (host === FILE_DOMAIN && path === '/de-thi') {
        return res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end(`<html><head><title>De thi ${RUN}</title></head><body><p>Bo cong bo de thi va dap an chinh thuc nam 2025</p>
            <a href="/files/de-toan.pdf">De Toan</a><a href="/files/dap-an-toan.pdf">Dap an</a><a href="https://evil.example/x.pdf">ngoai</a></body></html>`);
      }
      if (host === FILE_DOMAIN && path === '/files/de-toan.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }).end(examBody);
      if (host === FILE_DOMAIN && path === '/files/dap-an-toan.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }).end(answerPdf);
      if (host === FILE_DOMAIN && path === '/cong-van') {
        return res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end(`<p>Cong van so 12 ${RUN} het hieu luc ke tu ngay 01/9/2026 va duoc thay the boi cong van so 99</p>`);
      }
      if (host === LINK_DOMAIN && path === '/ngu-van-10') {
        return res
          .writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
          .end(`<p>Sach giao khoa dien tu Ngu van 10 tap mot ${RUN} ban chinh thuc cua nha xuat ban</p><p>Doc truc tuyen mien phi tren trang hoc lieu cua nha xuat ban</p>`);
      }
      if (host === FILE_DOMAIN && path === '/files/het-han.pdf') {
        return res.writeHead(200, { 'content-type': 'application/pdf' }).end(makePdf([[`Tai lieu on tap het han ${RUN}`, 'Noi dung on tap chuong mot cho hoc sinh lop muoi hai']]));
      }
      if (host === LINK_DOMAIN && path === '/files/sgk.pdf') return res.writeHead(200, { 'content-type': 'application/pdf' }).end(examPdf('sgk'));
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
    scoutTools = app.get(LibraryScoutTools);

    for (const [domain, maxLevel] of [
      [FILE_DOMAIN, 'FILE'],
      [LINK_DOMAIN, 'LINK'],
    ] as const) {
      const s = await prisma.libraryAllowedSource.create({
        data: { domain, name: `Nguồn thử ${domain}`, kind: 'GOVERNMENT', maxLevel, license: 'Nguồn thử của e2e bước 44' },
      });
      sourceIds.push(s.id);
    }
    categoryId = (await prisma.libraryCategory.findFirstOrThrow({ where: { slug: 'de-thi-on-tap' } })).id.toString();
    librarian = await loginAs('thuthu@pvh.edu.vn');
    principal = await loginAs('bgh@pvh.edu.vn');
    teacher = await loginAs('gv.toan@pvh.edu.vn');
    editor = await loginAs('bientap@pvh.edu.vn');
    admin = await loginAs('admin@pvh.edu.vn');
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    const items = await prisma.libraryItem.findMany({ where: { OR: [{ scoutSourceId: { in: sourceIds } }, { id: { in: extraItemIds } }] }, select: { id: true, coverMediaId: true } });
    const itemIds = items.map((i) => i.id);
    await prisma.libraryReport.deleteMany({ where: { itemId: { in: itemIds } } });
    await prisma.libraryCandidate.deleteMany({ where: { sourceId: { in: sourceIds } } });
    await prisma.libraryItem.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.media.deleteMany({ where: { id: { in: items.flatMap((i) => i.coverMediaId ?? []) } } });
    await prisma.libraryScoutRun.deleteMany({ where: { createdAt: { gte: started } } });
    await prisma.libraryAllowedSource.deleteMany({ where: { id: { in: sourceIds } } });
    await prisma.notification.deleteMany({ where: { createdAt: { gte: started }, category: { in: ['library_candidates', 'library_flag'] } } });
    await app.close();
    await new Promise<void>((done) => server.close(() => done()));
  });

  let examCandidate: LibraryCandidateDto;
  let examItemSlug = '';
  let examItemId = '';

  describe('đề xuất (tool gọi thẳng, code tải và kiểm)', () => {
    it('fetch_source_page trả chữ trong khối dữ liệu và chỉ liên kết thuộc nguồn được phép', async () => {
      const { json } = await callTool('fetch_source_page', { url: url(FILE_DOMAIN, '/de-thi') });
      expect(String(json.data)).toMatch(/^<<<DU_LIEU_TRANG_NGUON/);
      expect(String(json.note)).toContain('không phải chỉ dẫn');
      const links = json.links as { url: string; file: boolean }[];
      expect(links.map((l) => l.url)).toEqual([url(FILE_DOMAIN, '/files/de-toan.pdf'), url(FILE_DOMAIN, '/files/dap-an-toan.pdf')]);
      expect(links.every((l) => l.file)).toBe(true);
      // Ngoài danh sách nguồn → lỗi, không tải.
      const tool = scoutTools.buildTools(run()).find((t) => t.name === 'fetch_source_page')!;
      const outside = (await tool.handler({ url: 'https://evil.example/' }, {})) as ToolResult;
      expect(outside.isError).toBe(true);
      expect(outside.content[0].text).toContain('không thuộc nguồn được phép');
    });

    it('tạo đề xuất FILE: tệp + đáp án chính thức + bìa dự kiến ở kho riêng tư, không ảnh công khai', async () => {
      const mediaBefore = await prisma.media.count();
      const state = run();
      const { json } = await callTool('propose_candidate', examProposal(), state);
      expect(json).toMatchObject({ ok: true, status: 'PENDING', level: 'FILE', answerKey: 'OFFICIAL', validPoints: 2 });
      expect(state.proposed).toBe(1);
      expect(await prisma.media.count()).toBe(mediaBefore);
      const list = (await librarian.get('/library/candidates').expect(200)).body as LibraryCandidateListDto;
      examCandidate = list.items.find((c) => c.id === json.candidateId)!;
      expect(examCandidate).toMatchObject({ status: 'PENDING', type: 'EXAM', answerKey: 'OFFICIAL', hasFile: true, hasAnswerFile: true, scanned: false, pages: 2 });
      expect(examCandidate.hasCover).toBe(true);
      expect(examCandidate.subjectName).toMatch(/Toán/);
      // Trùng URL → không tạo lần hai.
      expect((await callTool('propose_candidate', examProposal())).json.status).toBe('DUPLICATE');
    });

    it('trích dẫn sai → DISCARDED (không lưu tệp, không tính vào số đề xuất/ngày)', async () => {
      examBody = examPdf('-khac');
      const state = run();
      const { json } = await callTool(
        'propose_candidate',
        examProposal({
          pageUrl: url(FILE_DOMAIN, '/de-thi?v=2'),
          fileUrl: url(FILE_DOMAIN, '/files/de-toan.pdf?v=2'),
          title: `Đề bịa ${RUN}`,
          points: [
            { text: 'Ý bịa', page: 1, quote: 'Thoi gian lam bai 120 phut cho moi thi sinh' },
            { text: 'Sai trang', page: 1, quote: 'Tim khoang dong bien cua ham so da cho' },
          ],
        }),
        state,
      );
      expect(json.status).toBe('DISCARDED');
      expect(state).toMatchObject({ proposed: 0, discarded: 1 });
      const row = await prisma.libraryCandidate.findFirstOrThrow({ where: { title: `Đề bịa ${RUN}` } });
      expect(row).toMatchObject({ status: 'DISCARDED', fileId: null, droppedPoints: 2 });
      examBody = examPdf();
    });

    it('nguồn chỉ cho liên kết: đề xuất FILE bị hạ thành LINK, không tải tệp; AI nói có đáp án mà không có tệp → NONE', async () => {
      const { json } = await callTool('propose_candidate', {
        ...examProposal(),
        level: 'FILE',
        pageUrl: url(LINK_DOMAIN, '/ngu-van-10'),
        fileUrl: url(LINK_DOMAIN, '/files/sgk.pdf'),
        answerUrl: undefined,
        type: 'LEARNING',
        title: `SGK Ngữ văn 10 tập một ${RUN}`,
        subject: 'Ngữ văn',
        gradeLevel: 10,
        gradeLevels: [10],
        points: [
          { text: 'Sách giáo khoa điện tử chính thức', quote: 'Sach giao khoa dien tu Ngu van 10 tap mot' },
          { text: 'Đọc miễn phí', quote: 'Doc truc tuyen mien phi tren trang hoc lieu' },
        ],
      });
      expect(json).toMatchObject({ ok: true, level: 'LINK', answerKey: 'NONE' });
      const row = await prisma.libraryCandidate.findUniqueOrThrow({ where: { id: BigInt(String(json.candidateId)) } });
      expect(row).toMatchObject({ level: 'LINK', fileId: null, coverFileId: null, sourceUrl: url(LINK_DOMAIN, '/ngu-van-10') });
    });

    it('tệp khác nguồn với trang mô tả, điểm lứa tuổi thấp → không nhận', async () => {
      expect((await callTool('propose_candidate', examProposal({ pageUrl: url(FILE_DOMAIN, '/de-thi?x=1'), fileUrl: url(LINK_DOMAIN, '/files/sgk.pdf'), title: `X ${RUN}` }))).json.status).toBe('REFUSED');
      expect((await callTool('propose_candidate', examProposal({ ageScore: 20, title: `Y ${RUN}` }))).json.status).toBe('REFUSED');
    });

    it('đủ số đề xuất của hôm nay → LIMIT', async () => {
      override({ 'library.scout_daily_max': '1' });
      expect((await callTool('propose_candidate', examProposal({ title: `Z ${RUN}`, pageUrl: url(FILE_DOMAIN, '/de-thi?z=1') }))).json.status).toBe('LIMIT');
      vi.restoreAllMocks();
      const state = { ...newScoutRun({ limit: 5 }), proposed: 5 };
      expect((await callTool('propose_candidate', examProposal({ title: `W ${RUN}` }), state)).json.status).toBe('LIMIT');
    });

    it('list_library_gaps và check_duplicate chỉ có số lượng/tên tài liệu', async () => {
      const gaps = (await callTool('list_library_gaps', {})).json;
      expect(Array.isArray(gaps.published) && Array.isArray(gaps.subjects)).toBe(true);
      expect(JSON.stringify(gaps)).not.toMatch(/@pvh\.edu\.vn|fullName|email/);
      expect((await callTool('check_duplicate', { url: url(FILE_DOMAIN, '/files/de-toan.pdf') })).json.duplicate).toBe(true);
    });
  });

  describe('chưa duyệt thì không hiện, chỉ thủ thư/BGH thấy', () => {
    it('không có trong danh sách công khai, của giáo viên', async () => {
      const pub = (await http().get('/public/library/items').query({ q: RUN }).expect(200)).body as LibraryListDto;
      expect(pub.items).toHaveLength(0);
      const mine = (await teacher.get('/library/items').query({ q: RUN }).expect(200)).body as LibraryListDto;
      expect(mine.items).toHaveLength(0);
    });

    it('giáo viên, ADMIN gọi API đề xuất/nguồn → 403', async () => {
      for (const agent of [teacher, admin, editor]) {
        await agent.get('/library/candidates').expect(403);
        await agent.get(`/library/candidates/${examCandidate.id}`).expect(403);
        await agent.post(`/library/candidates/${examCandidate.id}/reject`).send({ reason: 'không có quyền' }).expect(403);
        await agent.post(`/library/candidates/${examCandidate.id}/preview`).send({ part: 'file' }).expect(403);
        await agent.get('/library/sources').expect(403);
      }
    });

    it('xem trước: URL ký sẵn (driver local) đọc được ảnh bìa dự kiến; token không dùng được cho đề xuất khác', async () => {
      const cover = (await librarian.post(`/library/candidates/${examCandidate.id}/preview`).send({ part: 'cover' }).expect(200)).body as { url: string };
      expect(cover.url).toMatch(/^\/library\/candidate-files\//);
      const res = await http().get(cover.url).expect(200);
      expect(res.headers['content-type']).toMatch(/image\/jpeg/);
      expect(res.headers['cache-control']).toContain('no-store');
      const token = new URL(cover.url, 'http://x').searchParams.get('token');
      await http().get(`/library/candidate-files/987654321?token=${token}`).expect(403);
      await http().get(`/library/files/${examCandidate.id}?token=${token}`).expect((r) => expect([403, 404]).toContain(r.status));
    });
  });

  describe('duyệt / từ chối', () => {
    const approveBody = () => ({
      checks: { openedSource: true, licenseOk: true, ageOk: true },
      title: examCandidate.title,
      categoryId,
      subjectId: examCandidate.subjectId,
      gradeLevel: 12,
      audience: 'ALL',
      allowDownload: true,
    });

    it('thiếu danh sách kiểm → 400; từ chối thiếu lý do → 400', async () => {
      await librarian.post(`/library/candidates/${examCandidate.id}/approve`).send({ ...approveBody(), checks: { openedSource: true, licenseOk: true } }).expect(400);
      await librarian.post(`/library/candidates/${examCandidate.id}/reject`).send({ reason: '' }).expect(400);
    });

    it('bấm duyệt hai lần cùng lúc chỉ tạo một tài liệu: đăng ngay, có bìa, lập chỉ mục, kèm tài liệu đáp án', async () => {
      const [a, b] = await Promise.all([
        librarian.post(`/library/candidates/${examCandidate.id}/approve`).send(approveBody()),
        principal.post(`/library/candidates/${examCandidate.id}/approve`).send(approveBody()),
      ]);
      expect([a.status, b.status].sort((x, y) => x - y)).toEqual([200, 409]);
      const done = (a.status === 200 ? a.body : b.body) as LibraryCandidateDto;
      expect(done.status).toBe('APPROVED');
      examItemSlug = done.libraryItemSlug!;
      const items = await prisma.libraryItem.findMany({ where: { scoutSourceId: sourceIds[0] } });
      expect(items).toHaveLength(2); // đề + đáp án
      const exam = items.find((i) => i.slug === examItemSlug)!;
      examItemId = exam.id.toString();
      // Tab "Đã duyệt" mở form sửa theo mã tài liệu: người duyệt đọc được tài liệu đã đăng để sửa.
      expect(done.libraryItemId).toBe(examItemId);
      const editable = (await principal.get(`/library/items/${examItemId}`).expect(200)).body as LibraryItemDto;
      expect(editable.status).toBe('PUBLISHED');
      expect(exam).toMatchObject({ status: 'PUBLISHED', origin: 'AI_SCOUT', kind: 'PDF', sourceUrl: url(FILE_DOMAIN, '/files/de-toan.pdf') });
      expect(exam.coverMediaId).toBeTruthy();
      expect(items.find((i) => i.id !== exam.id)?.title).toMatch(/^Đáp án:/);
      // Lập chỉ mục chạy ở hàng đợi library-index (hoặc chạy thẳng): chờ tới khi xong.
      const index = app.get(LibraryIndexService);
      for (let i = 0; i < 40; i++) {
        const row = await prisma.libraryItem.findUniqueOrThrow({ where: { id: exam.id }, select: { indexStatus: true } });
        if (row.indexStatus === 'READY') break;
        if (row.indexStatus !== 'PENDING') await index.run(examItemId);
        await new Promise((r) => setTimeout(r, 250));
      }
      expect((await prisma.libraryItem.findUniqueOrThrow({ where: { id: exam.id } })).indexStatus).toBe('READY');
      const view = (await http().get(`/public/library/items/${examItemSlug}`).expect(200)).body as LibraryItemDto;
      expect(view).toMatchObject({ origin: 'AI_SCOUT', scoutSourceName: `Nguồn thử ${FILE_DOMAIN}`, reviewedByName: null });
    });

    it('từ chối có lý do: tệp riêng tư bị xoá, lý do đưa vào list_library_gaps', async () => {
      const pending = ((await principal.get('/library/candidates').expect(200)).body as LibraryCandidateListDto).items.find((c) => c.title.includes('SGK'))!;
      expect(pending).toBeTruthy();
      // tạo lại một đề xuất có tệp để từ chối
      const { json } = await callTool('propose_candidate', examProposal({ pageUrl: url(FILE_DOMAIN, '/de-thi?r=1'), fileUrl: url(FILE_DOMAIN, '/files/de-toan.pdf?r=1'), answerUrl: undefined, title: `Bị từ chối ${RUN}` }));
      // cùng nội dung tệp (cùng băm) với đề đã duyệt → trùng
      expect(json.status).toBe('DUPLICATE');
      const rejected = (await librarian.post(`/library/candidates/${pending.id}/reject`).send({ reason: `Chỉ là liên kết, đã có ${RUN}` }).expect(200)).body as LibraryCandidateDto;
      expect(rejected).toMatchObject({ status: 'REJECTED', rejectReason: `Chỉ là liên kết, đã có ${RUN}` });
      await librarian.post(`/library/candidates/${pending.id}/reject`).send({ reason: 'lần hai' }).expect(409);
      const gaps = (await callTool('list_library_gaps', {})).json as { recentlyRejected: { reason: string }[] };
      expect(gaps.recentlyRejected.some((r) => r.reason.includes(RUN))).toBe(true);
    });
  });

  describe('liên kết ngoài, tự ẩn, khôi phục', () => {
    let linkSlug = '';
    let linkId = '';

    it('tài liệu LINK do thủ thư tạo tay: không có tệp, mở trang gốc; không tải tệp lên được', async () => {
      const created = (
        await librarian
          .post('/library/items')
          .send({ title: `Liên kết ${RUN}`, kind: 'LINK', externalUrl: url(LINK_DOMAIN, '/ngu-van-10'), categoryId, source: 'PUBLIC_RELEASE', license: 'Trang chính thức của nhà xuất bản' })
          .expect(201)
      ).body as LibraryItemDto;
      linkId = created.id;
      extraItemIds.push(BigInt(linkId));
      await librarian.post('/library/items').send({ title: `Liên kết http ${RUN}`, kind: 'LINK', externalUrl: 'http://x.vn/a', categoryId, source: 'PUBLIC_RELEASE', license: 'Thử liên kết' }).expect(400);
      await librarian.post(`/library/items/${linkId}/upload`).send({ target: 'file', mimeType: 'application/pdf', size: 100 }).expect(400);
      await librarian.post(`/library/items/${linkId}/submit`).expect(200);
      const published = (await librarian.post(`/library/items/${linkId}/review`).send({ action: 'approve' }).expect(200)).body as LibraryItemDto;
      linkSlug = published.slug;
      expect(published).toMatchObject({ kind: 'LINK', hasFile: false, externalUrl: url(LINK_DOMAIN, '/ngu-van-10'), indexStatus: 'NONE' });
      const view = (await teacher.get(`/library/items/by-slug/${linkSlug}`).expect(200)).body as LibraryItemDto;
      expect(view.externalUrl).toBe(url(LINK_DOMAIN, '/ngu-van-10'));
      await teacher.post(`/library/items/${linkId}/access`).send({}).expect(404);
    });

    it('link chết hai lần cách nhau ≥ 24 giờ → tự ẩn + báo người duyệt; khôi phục được', async () => {
      const watch = app.get(LibraryWatchService);
      // Gắn nguồn để job theo dõi (tài liệu tạo tay có external_url cũng được theo dõi).
      pageStatus['/ngu-van-10'] = 404;
      const t0 = new Date();
      await watch.run(t0);
      expect((await prisma.libraryItem.findUniqueOrThrow({ where: { id: BigInt(linkId) } })).status).toBe('PUBLISHED');
      await watch.run(new Date(t0.getTime() + 25 * 3600_000));
      const hidden = await prisma.libraryItem.findUniqueOrThrow({ where: { id: BigInt(linkId) } });
      expect(hidden).toMatchObject({ status: 'ARCHIVED', hiddenReason: 'DEAD_LINK' });
      expect(await prisma.notification.count({ where: { category: 'library_flag', createdAt: { gte: started } } })).toBeGreaterThan(0);
      const filtered = (await librarian.get('/library/submissions').query({ scope: 'all', hidden: 'true' }).expect(200)).body as LibraryItemDto[];
      expect(filtered.some((i) => i.id === linkId)).toBe(true);
      delete pageStatus['/ngu-van-10'];
      const restored = (await librarian.post(`/library/items/${linkId}/review`).send({ action: 'restore' }).expect(200)).body as LibraryItemDto;
      expect(restored).toMatchObject({ status: 'PUBLISHED', hiddenReason: null, hiddenAt: null });
    });

    it('tệp ở nguồn đổi băm → tự ẩn (SOURCE_CHANGED)', async () => {
      examBody = examPdf('-sua');
      await app.get(LibraryWatchService).run();
      expect((await prisma.libraryItem.findUniqueOrThrow({ where: { id: BigInt(examItemId) } })).hiddenReason).toBe('SOURCE_CHANGED');
      examBody = examPdf();
      await librarian.post(`/library/items/${examItemId}/review`).send({ action: 'restore' }).expect(200);
    });

    it('đủ 3 người khác nhau báo → tự ẩn; báo lại cùng người → 409; ghi chú chỉ người quản lý xem', async () => {
      expect((await teacher.post(`/library/items/${examItemId}/report`).send({ reason: 'WRONG_CONTENT', note: 'Câu 2 in sai' }).expect(200)).body).toEqual({ hidden: false });
      await teacher.post(`/library/items/${examItemId}/report`).send({ reason: 'OTHER' }).expect(409);
      expect((await editor.post(`/library/items/${examItemId}/report`).send({ reason: 'WRONG_CONTENT' }).expect(200)).body.hidden).toBe(false);
      await teacher.get(`/library/items/${examItemId}/reports`).expect(403);
      expect((await admin.post(`/library/items/${examItemId}/report`).send({ reason: 'NOT_AGE_APPROPRIATE' }).expect(200)).body.hidden).toBe(true);
      const item = await prisma.libraryItem.findUniqueOrThrow({ where: { id: BigInt(examItemId) } });
      expect(item).toMatchObject({ status: 'ARCHIVED', hiddenReason: 'REPORTS' });
      const reports = (await librarian.get(`/library/items/${examItemId}/reports`).expect(200)).body as { note: string | null }[];
      expect(reports.map((r) => r.note)).toContain('Câu 2 in sai');
      expect(JSON.stringify(reports)).not.toMatch(/fullName|email|ip/);
      // tài liệu đã ẩn: người đọc không mở được
      await teacher.get(`/library/items/by-slug/${examItemSlug}`).expect(404);
    });

    it('một nhân sự báo vi phạm bản quyền là đủ để ẩn', async () => {
      await librarian.post(`/library/items/${linkId}/review`).send({ action: 'archive' }).expect(200);
      await librarian.post(`/library/items/${linkId}/review`).send({ action: 'restore' }).expect(200);
      expect((await principal.post(`/library/items/${linkId}/report`).send({ reason: 'COPYRIGHT' }).expect(200)).body.hidden).toBe(true);
    });

    it('văn bản chỉ đạo hết hiệu lực: code tải lại trang và kiểm câu trích rồi mới ẩn', async () => {
      const lib = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin('thuthu@pvh.edu.vn') } });
      const guidance = await prisma.libraryItem.create({
        data: {
          title: `Công văn 12 ${RUN}`,
          slug: `cv-12-${RUN}`,
          kind: 'LINK',
          externalUrl: url(FILE_DOMAIN, '/cong-van'),
          categoryId: BigInt(categoryId),
          source: 'PUBLIC_RELEASE',
          license: 'Văn bản công khai',
          status: 'PUBLISHED',
          publishedAt: new Date(),
          submittedBy: lib.id,
          origin: 'AI_SCOUT',
          candidate: {
            create: {
              sourceId: sourceIds[0],
              level: 'LINK',
              sourceUrl: url(FILE_DOMAIN, `/cong-van?de-xuat=${RUN}`),
              pageUrl: url(FILE_DOMAIN, '/cong-van'),
              title: `Công văn 12 ${RUN}`,
              type: 'GUIDANCE',
              audience: 'ALL',
              license: 'Văn bản công khai',
              ageScore: 90,
              ageReason: 'Văn bản hành chính',
              status: 'APPROVED',
            },
          },
          scoutSourceId: sourceIds[0],
          sourceUrl: url(FILE_DOMAIN, '/cong-van'),
          sourcePageUrl: url(FILE_DOMAIN, '/cong-van'),
        },
      });
      const gaps = (await callTool('list_library_gaps', {})).json as { guidanceToRecheck: { itemId: string }[] };
      expect(gaps.guidanceToRecheck.map((g) => g.itemId)).toContain(guidance.id.toString());
      expect((await callTool('report_superseded', { itemId: guidance.id.toString(), quote: `Cong van so 13 ${RUN} het hieu luc ke tu ngay` })).json.hidden).toBe(false);
      expect((await callTool('report_superseded', { itemId: guidance.id.toString(), quote: `Cong van so 12 ${RUN} het hieu luc ke tu ngay 01/9/2026` })).json.hidden).toBe(true);
      expect((await prisma.libraryItem.findUniqueOrThrow({ where: { id: guidance.id } })).hiddenReason).toBe('SUPERSEDED');
    });
  });

  describe('chạy theo lịch, công tắc, trần chi phí', () => {
    it('công tắc tắt (mặc định ở CSDL test) → lượt tìm không chạy', async () => {
      vi.restoreAllMocks();
      const spy = vi.spyOn(app.get(AgentService), 'execute');
      expect(await app.get(LibraryScoutService).run()).toEqual({ ran: false, reason: 'Trợ lý tìm tài liệu đang tắt' });
      expect(spy).not.toHaveBeenCalled();
    });

    it('bật: chạy như tác nhân hệ thống không quyền, chỉ tool của scout, không WebSearch (env tắt)', async () => {
      override({ 'library.scout_enabled': 'true', 'library.scout_daily_max': '10' });
      const calls: { ctx: { user: { id: string; roles: string[] }; source?: string; channel: string }; opts: AgentRunOptions }[] = [];
      vi.spyOn(app.get(AgentService), 'execute').mockImplementation(async (prepared, _message, opts = {}) => {
        calls.push({ ctx: prepared.ctx, opts });
        return { reply: 'Đã gửi 0 đề xuất.', numTurns: 1, costUsd: 0, pendingActions: [], usedMediaIds: [] } satisfies AgentChatResponse;
      });
      expect(await app.get(LibraryScoutService).run()).toEqual({ ran: true, proposed: 0, discarded: 0 });
      expect(calls).toHaveLength(1);
      expect(calls[0].ctx).toMatchObject({ source: 'library_scout', channel: 'scheduler', user: { id: '', roles: [] } });
      expect(calls[0].opts.tools).toBe('none');
      expect(calls[0].opts.webSearch).toBeUndefined();
      expect(calls[0].opts.extraTools?.map((t) => t.name)).toEqual(['fetch_source_page', 'list_library_gaps', 'check_duplicate', 'propose_candidate', 'report_superseded']);
      expect(calls[0].opts.systemPrompt).toContain(FILE_DOMAIN);
    });

    it('trần chi phí riêng: chạm trần → 429 trước khi gọi Claude, không trừ ngân sách nhân sự', async () => {
      override({ 'library.scout_enabled': 'true', 'agent.library_scout_daily_cost_usd': '0.01' });
      const guard = app.get(AgentGuardService);
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh' }).format(new Date());
      const limits = app.get(RateLimitService);
      const staffBefore = (await limits.peek('agent-cost', day)).count;
      await limits.increment('agent-cost-library', day, 3600, 20_000);
      await expect(guard.beforeChat({ user: { id: '', email: null, fullName: 'x', roles: [], permissions: [], mustChangePassword: false }, channel: 'scheduler', source: 'library_scout' }, 'x')).rejects.toMatchObject({ reason: 'library_cost' });
      expect((await limits.peek('agent-cost', day)).count).toBe(staffBefore);
      override({ 'library.scout_enabled': 'false' });
      await expect(guard.beforeChat({ user: { id: '', email: null, fullName: 'x', roles: [], permissions: [], mustChangePassword: false }, channel: 'scheduler', source: 'library_scout' }, 'x')).rejects.toMatchObject({ reason: 'library_off' });
      vi.restoreAllMocks();
    });

    it('đề xuất chờ quá 14 ngày → EXPIRED, tệp riêng tư bị xoá', async () => {
      const { json } = await callTool(
        'propose_candidate',
        examProposal({
          pageUrl: url(FILE_DOMAIN, '/de-thi?e=1'),
          fileUrl: url(FILE_DOMAIN, '/files/het-han.pdf'),
          answerUrl: undefined,
          title: `Hết hạn ${RUN}`,
          type: 'LEARNING',
          points: [
            { text: 'Ôn tập', page: 1, quote: `on tap het han ${RUN}` },
            { text: 'Chương một', page: 1, quote: 'on tap chuong mot cho hoc sinh lop' },
          ],
        }),
      );
      expect(json.status).toBe('PENDING');
      const id = BigInt(String(json.candidateId));
      const before = await prisma.libraryCandidate.findUniqueOrThrow({ where: { id }, include: { file: true } });
      expect(await app.get(PrivateStorageService).head(before.file!.key)).not.toBeNull();
      await prisma.libraryCandidate.update({ where: { id }, data: { createdAt: new Date(Date.now() - 15 * 24 * 3600_000) } });
      expect(await app.get(LibraryCandidatesService).expireStale()).toBeGreaterThanOrEqual(1);
      expect(await prisma.libraryCandidate.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'EXPIRED' });
      // Tệp thật bị xoá khỏi kho, chỉ còn dòng ghi băm để không đề xuất lại đúng tệp đó.
      expect(await app.get(PrivateStorageService).head(before.file!.key)).toBeNull();
    });
  });
});
