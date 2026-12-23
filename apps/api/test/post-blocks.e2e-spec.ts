// Bước 30 – soạn bài đầy đủ: web và AI Agent đi qua cùng một đường lưu nên cho ra CÙNG một HTML đã lọc và cùng danh
// sách tệp đính kèm; trang công khai có sapo, bài liên quan, tải tệp đính kèm dạng attachment.
// Cần PostgreSQL (đã migrate + seed) và Redis. Không gọi Claude hay Telegram thật: tool của agent được gọi thẳng.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { PNG, uploadMedia } from './media-helper.js';
import { hasLogin, newLogin } from '../src/features/users/user-emails.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const SEED_TEACHER = 'gv.toan@pvh.edu.vn';
const uploadDir = mkdtempSync(join(tmpdir(), 'pvh-uploads-'));
process.env.UPLOAD_DIR = uploadDir;

const TAG = `B30-${Date.now()}`;
const tagLower = TAG.toLowerCase();
const TEACHER = `${tagLower}.gv@test.pvh.edu.vn`;
const OTHER = `${tagLower}.gv2@test.pvh.edu.vn`;
const PRINCIPAL = `${tagLower}.bgh@test.pvh.edu.vn`;
const TEST_USERS = [
  { email: TEACHER, role: 'TEACHER' },
  { email: OTHER, role: 'TEACHER' },
  { email: PRINCIPAL, role: 'PRINCIPAL' },
];
const PDF = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n');
const PDF_MIME = 'application/pdf';

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };

describe('Soạn bài đầy đủ, web và AI như nhau (bước 30, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: import('./../src/infrastructure/database/prisma.service.js').PrismaService;
  let usersService: import('./../src/features/users/users.service.js').UsersService;
  let PostsAgentTools: typeof import('./../src/features/posts/posts.agent-tools.js').PostsAgentTools;
  let withAudit: typeof import('./../src/features/agent/with-audit.js').withAudit;
  let AuditLogService: typeof import('./../src/features/audit-log/audit-log.service.js').AuditLogService;
  let RateLimitService: typeof import('./../src/infrastructure/rate-limit/rate-limit.service.js').RateLimitService;

  beforeAll(async () => {
    const { AppModule } = await import('./../src/app.module.js');
    ({ PostsAgentTools } = await import('./../src/features/posts/posts.agent-tools.js'));
    ({ withAudit } = await import('./../src/features/agent/with-audit.js'));
    ({ AuditLogService } = await import('./../src/features/audit-log/audit-log.service.js'));
    ({ RateLimitService } = await import('./../src/infrastructure/rate-limit/rate-limit.service.js'));
    const { UsersService } = await import('./../src/features/users/users.service.js');
    const { PrismaService } = await import('./../src/infrastructure/database/prisma.service.js');
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    usersService = app.get(UsersService);

    const seed = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin(SEED_TEACHER) } });
    for (const u of TEST_USERS) {
      const role = await prisma.role.findUniqueOrThrow({ where: { code: u.role } });
      await prisma.user.create({
        data: { emails: newLogin(u.email), fullName: `${TAG} ${u.role}`, passwordHash: seed.passwordHash, roles: { create: { roleId: role.id } } },
      });
    }
  }, 60_000);

  afterAll(async () => {
    try {
      const ids = (await prisma.user.findMany({ where: { emails: hasLogin({ in: TEST_USERS.map((u) => u.email) }) }, select: { id: true } })).map((u) => u.id);
      await withHistoryPurge(prisma, (tx) => tx.post.deleteMany({ where: { authorId: { in: ids } } }));
      await prisma.media.deleteMany({ where: { uploadedBy: { in: ids } } });
      await prisma.notification.deleteMany({ where: { userId: { in: ids } } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: ids } } });
      await prisma.userToken.deleteMany({ where: { userId: { in: ids } } });
      await prisma.user.deleteMany({ where: { id: { in: ids } } });
    } finally {
      await app.close();
      rmSync(uploadDir, { recursive: true, force: true });
    }
  });

  // ── Hỗ trợ ────────────────────────────────────────────────────────────────────────────────────
  async function loginAs(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return agent;
  }
  type Agent = Awaited<ReturnType<typeof loginAs>>;
  const upload = async (agent: Agent, data: Buffer, mime: string) => (await uploadMedia(app, agent, data, mime)).body as { id: string; url: string; kind: string };

  // Gọi tool thật của agent (bọc withAudit như AgentService), không gọi Claude.
  async function toolsOf(email: string) {
    const user = (await usersService.findAuthUserByEmail(email))!;
    const ctx = { user, channel: 'telegram' as const, usedMediaIds: [] as string[] };
    const tools = app.get(PostsAgentTools).buildTools(ctx).map((t) => withAudit(t, ctx, app.get(AuditLogService)));
    return async (name: string, args: Record<string, unknown>) => {
      const res = await (tools.find((t) => t.name === name)!.handler as (a: unknown, e: unknown) => Promise<ToolResult>)(args, {});
      return { ok: !res.isError, text: res.content[0].text ?? '', json: () => JSON.parse(res.content[0].text ?? '{}') };
    };
  }

  const stored = (id: string) =>
    prisma.post.findUniqueOrThrow({
      where: { id: BigInt(id) },
      include: { attachments: { orderBy: { sortOrder: 'asc' }, select: { mediaId: true, displayName: true, sortOrder: true } } },
    });

  // Bài mẫu "Tuần lễ đọc sách": sapo, 3 mục có tiêu đề, danh sách, bảng 4 hàng, ảnh có chú thích giữa bài, album 3 ảnh,
  // YouTube, phân cách, hộp nổi bật; 1 PDF đính kèm.
  const sample = (ids: { img: string; g1: string; g2: string; g3: string }) =>
    '<aside class="callout callout-info"><p><strong>Thời gian:</strong> 21/4 – 27/4</p><p><strong>Nền tảng tổ chức:</strong> Thư viện số</p></aside>' +
    '<h2>1. Mục đích</h2><p>Lan toả văn hoá đọc trong học sinh.</p>' +
    '<ul><li>Đọc sách mỗi ngày<ul><li>15 phút</li></ul></li><li>Chia sẻ cảm nhận</li></ul>' +
    `<figure class="img img-center"><img data-media-id="${ids.img}"><figcaption>Học sinh đọc sách tại thư viện</figcaption></figure>` +
    '<h2>2. Giải thưởng</h2><ol><li>Giải Nhất</li><li>Giải Nhì</li></ol>' +
    '<h2>3. Cách tính điểm</h2>' +
    '<table><thead><tr><th>Hạng mục</th><th>Điểm</th></tr></thead><tbody><tr><td>Nội dung</td><td>5</td></tr><tr><td>Hình thức</td><td>3</td></tr><tr><td>Sáng tạo</td><td>2</td></tr></tbody></table>' +
    `<figure class="gallery" data-layout="grid"><img data-media-id="${ids.g1}" alt="Ảnh 1"><img data-media-id="${ids.g2}"><img data-media-id="${ids.g3}"><figcaption>Một số hình ảnh</figcaption></figure>` +
    '<div class="embed-youtube" data-youtube-id="dQw4w9WgXcQ"></div>' +
    '<hr>' +
    '<p style="text-align:center"><strong><em>Hãy cùng đọc sách mỗi ngày!</em></strong></p>';

  // ── 1. Hai đường như nhau ────────────────────────────────────────────────────────────────────
  it('cùng bài mẫu qua API web và qua tool AI cho cùng content, ảnh đại diện và tệp đính kèm', async () => {
    const teacher = await loginAs(TEACHER);
    const [img, g1, g2, g3] = [await upload(teacher, PNG, 'image/png'), await upload(teacher, PNG, 'image/png'), await upload(teacher, PNG, 'image/png'), await upload(teacher, PNG, 'image/png')];
    const pdf = await upload(teacher, PDF, PDF_MIME);
    expect(pdf.kind).toBe('DOCUMENT');
    const content = sample({ img: img.id, g1: g1.id, g2: g2.id, g3: g3.id });
    const common = {
      summary: 'Trường phát động Tuần lễ đọc sách 2026.',
      content,
      thumbnailMediaId: img.id,
      thumbnailCaption: 'Lễ phát động',
      attachments: [{ mediaId: pdf.id, name: 'Thể lệ cuộc thi' }],
    };

    const web = (await teacher.post('/posts').send({ title: `${TAG} tuần lễ đọc sách web`, ...common }).expect(201)).body as { id: string };
    const call = await toolsOf(TEACHER);
    const ai = await call('create_post_with_media', { title: `${TAG} tuần lễ đọc sách AI`, ...common });
    expect(ai.ok).toBe(true);
    const aiResult = ai.json();
    expect(aiResult.previewUrl).toMatch(new RegExp(`/giao-vien/bai-viet/${aiResult.id}$`));
    expect(aiResult.attachments).toBe(1);

    const [a, b] = [await stored(web.id), await stored(aiResult.id)];
    expect(b.content).toBe(a.content);
    expect(b.attachments).toEqual(a.attachments);
    expect(b.thumbnailMediaId).toBe(a.thumbnailMediaId);
    expect(b.thumbnailCaption).toBe('Lễ phát động');
    expect(b.summary).toBe(a.summary);
    expect(a.source).toBe('WEB');
    expect(b.source).toBe('TELEGRAM');

    // Nội dung đã lưu có đủ các khối, ảnh do server dựng URL từ id, alt mặc định theo chú thích.
    const html = a.content;
    expect(html.match(/<h2>/g)).toHaveLength(3);
    expect(html).toContain('<thead><tr><th>Hạng mục</th><th>Điểm</th></tr></thead>');
    expect(html.match(/<tr>/g)).toHaveLength(4);
    expect(html).toContain('<aside class="callout callout-info">');
    expect(html).toContain('<hr />');
    expect(html).toContain('<p style="text-align:center">');
    expect(html).toContain(`data-media-id="${img.id}"`);
    expect(html).toContain('alt="Học sinh đọc sách tại thư viện"');
    expect(html).toMatch(/<figure class="gallery" data-layout="grid">(<img [^>]+>){3}<figcaption>Một số hình ảnh<\/figcaption><\/figure>/);
    expect(html).toContain('alt="Một số hình ảnh – ảnh 2"');
    expect(html).toContain('<div class="embed-youtube" data-youtube-id="dQw4w9WgXcQ"></div>');
    expect(html).toContain('/media/files/');
    expect(a.attachments).toEqual([{ mediaId: BigInt(pdf.id), displayName: 'Thể lệ cuộc thi', sortOrder: 0 }]);

    // Audit chỉ ghi số lượng, không ghi nội dung.
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'post.create', targetId: BigInt(web.id) } });
    expect(audit.payload).toMatchObject({ params: { images: 4, videos: 0, attachments: 1 } });
    expect(JSON.stringify(audit.payload)).not.toContain('Lan toả');
  });

  it('bộ quét XSS chạy qua cả đường AI: kết quả giống đường web và không còn mã độc', async () => {
    const teacher = await loginAs(TEACHER);
    const evil =
      '<p>an toàn</p><script>alert(1)</script><img src="x" onerror="alert(1)"><a href="javascript:alert(1)">x</a>' +
      '<iframe src="https://evil.example"></iframe><p style="color:red" data-x="1" class="pwn">màu</p>' +
      '<div class="embed-youtube" data-youtube-id="khong-hop-le"></div><svg onload="alert(1)"></svg>' +
      '<aside class="callout evil" onclick="alert(1)"><p>hộp</p></aside><table onmouseover="x"><tbody><tr><td colspan="99">ô</td></tr></tbody></table>';
    const web = (await teacher.post('/posts').send({ title: `${TAG} xss web`, content: evil }).expect(201)).body as { id: string };
    const ai = (await (await toolsOf(TEACHER))('create_post_with_media', { title: `${TAG} xss AI`, content: evil })).json();
    const [a, b] = [await stored(web.id), await stored(ai.id)];
    expect(b.content).toBe(a.content);
    expect(a.content).not.toMatch(/<script|<iframe|<svg|onerror|onclick|onmouseover|javascript:|style="color|data-x|pwn|evil|colspan|embed-youtube/i);
    expect(a.content).toContain('<aside class="callout">');
  });

  it('media id của người khác bị từ chối (web và AI); người có quyền duyệt được dùng ảnh trong thư viện chung', async () => {
    const other = await loginAs(OTHER);
    const foreign = await upload(other, PNG, 'image/png');
    const content = `<figure class="img img-full"><img data-media-id="${foreign.id}" alt="x"></figure>`;

    const teacher = await loginAs(TEACHER);
    const res = await teacher.post('/posts').send({ title: `${TAG} ảnh người khác`, content }).expect(400);
    expect(res.body.message).toMatch(/không phải của bạn/);
    const ai = await (await toolsOf(TEACHER))('create_post_with_media', { title: `${TAG} ảnh người khác AI`, content });
    expect(ai.ok).toBe(false);
    expect(ai.text).toMatch(/không phải của bạn/);
    await teacher.post('/posts').send({ title: `${TAG} pdf người khác`, content: '<p>x</p>', thumbnailMediaId: foreign.id }).expect(400);

    const principal = await loginAs(PRINCIPAL);
    await principal.post('/posts').send({ title: `${TAG} BGH dùng ảnh chung`, content }).expect(201);

    // Ảnh không đặt được vào khối tệp đính kèm, PDF không đặt được vào khối ảnh.
    const pdf = await upload(teacher, PDF, PDF_MIME);
    const own = await upload(teacher, PNG, 'image/png');
    await teacher.post('/posts').send({ title: `${TAG} sai loại`, content: '<p>x</p>', attachments: [{ mediaId: own.id }] }).expect(400);
    const wrong = await teacher.post('/posts').send({ title: `${TAG} sai loại 2`, content: `<figure class="img img-full"><img data-media-id="${pdf.id}"></figure>` }).expect(400);
    expect(wrong.body.message).toMatch(/tệp đính kèm/);
  });

  // ── 2. Sửa bài nháp bằng lời (update_post_draft) ─────────────────────────────────────────────
  it('update_post_draft: chỉ bài nháp/bị từ chối của chính mình, cùng đường lưu; gọi lại cùng nội dung không tạo bản sửa', async () => {
    const call = await toolsOf(TEACHER);
    const created = (await call('create_post_with_media', { title: `${TAG} bài để sửa`, content: '<p>Mở đầu</p>' })).json();

    const current = (await call('get_post_draft', { postId: created.id })).json();
    expect(current.content).toBe('<p>Mở đầu</p>');
    const table = '<table><tbody><tr><th>Lớp</th><th>Điểm</th></tr><tr><td>10A1</td><td>9</td></tr></tbody></table>';
    const updated = await call('update_post_draft', { postId: created.id, content: current.content + table });
    expect(updated.ok).toBe(true);
    expect(updated.json().changed).toEqual(['content']);
    expect((await stored(created.id)).content).toBe(`<p>Mở đầu</p><table><thead><tr><th>Lớp</th><th>Điểm</th></tr></thead><tbody><tr><td>10A1</td><td>9</td></tr></tbody></table>`);

    const audits = () => prisma.auditLog.count({ where: { action: 'post.update', targetId: BigInt(created.id) } });
    const before = await audits();
    const again = await call('update_post_draft', { postId: created.id, content: current.content + table });
    expect(again.json().changed).toEqual([]);
    expect(await audits()).toBe(before);

    // Bài của người khác: không xem, không sửa được.
    const otherPost = (await (await toolsOf(OTHER))('create_post_with_media', { title: `${TAG} bài của người khác`, content: '<p>x</p>' })).json();
    const denied = await call('update_post_draft', { postId: otherPost.id, content: '<p>chiếm</p>' });
    expect(denied.ok).toBe(false);
    expect(denied.text).toMatch(/không có quyền/i);
    expect((await call('get_post_draft', { postId: otherPost.id })).ok).toBe(false);
    expect((await stored(otherPost.id)).content).toBe('<p>x</p>');

    // Bài đã đăng: không sửa qua đường nháp.
    await prisma.post.update({ where: { id: BigInt(created.id) }, data: { status: 'PUBLISHED', publishedAt: new Date() } });
    const published = await call('update_post_draft', { postId: created.id, title: `${TAG} đổi tên` });
    expect(published.ok).toBe(false);
    expect((await stored(created.id)).title).toBe(`${TAG} bài để sửa`);
  });

  // ── 3. Trang công khai ───────────────────────────────────────────────────────────────────────
  it('trang công khai: sapo, chú thích ảnh đại diện, bài liên quan đúng chuyên mục, tải tệp đính kèm dạng attachment', async () => {
    const teacher = await loginAs(TEACHER);
    const principal = await loginAs(PRINCIPAL);
    const [cat, otherCat] = await prisma.category.findMany({ orderBy: { id: 'asc' }, take: 2 });
    const pdf = await upload(teacher, PDF, PDF_MIME);
    const img = await upload(teacher, PNG, 'image/png');
    const publish = async (title: string, categoryId: bigint, extra: object = {}) => {
      const post = (await teacher.post('/posts').send({ title: `${TAG} ${title}`, content: '<p>Nội dung</p>', categoryId: categoryId.toString(), ...extra }).expect(201)).body as { id: string; slug: string };
      await teacher.post(`/posts/${post.id}/submit`).expect(200);
      await principal.post(`/posts/${post.id}/approve`).send({}).expect(200);
      return post;
    };
    const related1 = await publish('liên quan 1', cat.id);
    const related2 = await publish('liên quan 2', cat.id);
    const otherCategory = await publish('chuyên mục khác', otherCat.id);
    const draft = (await teacher.post('/posts').send({ title: `${TAG} nháp cùng chuyên mục`, content: '<p>x</p>', categoryId: cat.id.toString(), attachments: [{ mediaId: pdf.id, name: 'Nháp' }] }).expect(201)).body as { id: string; slug: string };
    const main = await publish('bài chính', cat.id, {
      summary: 'Sapo của bài chính.',
      thumbnailMediaId: img.id,
      thumbnailCaption: 'Ảnh đại diện',
      attachments: [{ mediaId: pdf.id, name: 'Thể lệ / cuộc thi <b>' }],
    });

    const page = (await request(app.getHttpServer()).get(`/public/posts/${main.slug}`).expect(200)).body;
    expect(page.summary).toBe('Sapo của bài chính.');
    expect(page.thumbnailCaption).toBe('Ảnh đại diện');
    expect(page.attachments).toEqual([{ id: pdf.id, name: 'Thể lệ cuộc thi b', mimeType: PDF_MIME, size: PDF.length }]);
    const relatedIds = (page.related as { id: string }[]).map((p) => p.id);
    expect(page.related.length).toBeLessThanOrEqual(5);
    expect(relatedIds).toEqual(expect.arrayContaining([related1.id, related2.id]));
    expect(relatedIds).not.toContain(main.id);
    expect(relatedIds).not.toContain(otherCategory.id);
    expect(relatedIds).not.toContain(draft.id);
    // Không lộ dữ liệu quản trị trong bài liên quan.
    expect(Object.keys(page.related[0]).sort()).toEqual(['categoryName', 'categorySlug', 'excerpt', 'id', 'publishedAt', 'slug', 'thumbnailHeight', 'thumbnailUrl', 'thumbnailWidth', 'title', 'viewCount']);

    const file = await request(app.getHttpServer())
      .get(`/public/posts/${main.slug}/attachments/${pdf.id}`)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      })
      .expect(200);
    expect(file.headers['content-disposition']).toMatch(/^attachment; filename="The le cuoc thi b\.pdf"; filename\*=UTF-8''/);
    expect(file.headers['content-type']).toContain(PDF_MIME);
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.compare(file.body as Buffer, PDF)).toBe(0);

    // Bài chưa đăng, id lạ, id không phải số: 404 như nhau.
    await request(app.getHttpServer()).get(`/public/posts/${draft.slug}/attachments/${pdf.id}`).expect(404);
    await request(app.getHttpServer()).get(`/public/posts/${main.slug}/attachments/${img.id}`).expect(404);
    await request(app.getHttpServer()).get(`/public/posts/${main.slug}/attachments/abc`).expect(404);

    // File của kho local cũng luôn tải về (không mở PDF trong trang).
    const row = await prisma.media.findUniqueOrThrow({ where: { id: BigInt(pdf.id) } });
    const direct = await request(app.getHttpServer()).get(`/media/files/${row.storageKey}`).expect(200);
    expect(direct.headers['content-disposition']).toBe('attachment');
  });

  it('tải tệp đính kèm bị giới hạn tần suất theo IP (RateLimitService)', async () => {
    const limits = app.get(RateLimitService);
    // supertest gọi từ máy cục bộ: IP có thể ở một trong các dạng này.
    const ips = ['::ffff:127.0.0.1', '127.0.0.1', '::1'];
    try {
      for (const ip of ips) await limits.increment('attachment-download', ip, 60, 60);
      const res = await request(app.getHttpServer()).get('/public/posts/khong-co/attachments/1').expect(429);
      expect(res.body.message).toMatch(/quá nhanh/);
    } finally {
      for (const ip of ips) await limits.reset('attachment-download', ip);
    }
  });
});
