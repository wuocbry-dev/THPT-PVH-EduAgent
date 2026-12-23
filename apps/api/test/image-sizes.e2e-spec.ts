// Bước 50 – kích thước ảnh: ghi ở mọi đường tạo ảnh (web, Telegram/buffer), chèn vào nội dung lúc ĐỌC (công khai và
// cổng) mà nội dung trong CSDL không đổi, không thêm phiên bản; width/height do client gửi bị bỏ khi lưu; ảnh gửi kèm
// của AI thành khối img-auto. Cần PostgreSQL + Redis. Không gọi Claude hay Telegram thật: tool của agent được gọi thẳng.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { uploadMedia } from './media-helper.js';
import { hasLogin, newLogin } from '../src/features/users/user-emails.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const SEED_TEACHER = 'gv.toan@pvh.edu.vn';
const uploadDir = mkdtempSync(join(tmpdir(), 'pvh-uploads-'));
process.env.UPLOAD_DIR = uploadDir;

const TAG = `B50-${Date.now()}`;
const tagLower = TAG.toLowerCase();
const TEACHER = `${tagLower}.gv@test.pvh.edu.vn`;
const PRINCIPAL = `${tagLower}.bgh@test.pvh.edu.vn`;
const TEST_USERS = [
  { email: TEACHER, role: 'TEACHER' },
  { email: PRINCIPAL, role: 'PRINCIPAL' },
];

// PNG tối thiểu có IHDR với kích thước cho trước (đủ cho nhận dạng loại và đọc kích thước).
function png(width: number, height: number): Buffer {
  const u32 = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), u32(13), Buffer.from('IHDR'), u32(width), u32(height), Buffer.alloc(64, 7)]);
}

type ToolResult = { content: { type: string; text?: string }[]; isError?: boolean };

describe('Kích thước ảnh và bố cục theo kích thước thật (bước 50, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: import('./../src/infrastructure/database/prisma.service.js').PrismaService;
  let usersService: import('./../src/features/users/users.service.js').UsersService;
  let media: import('./../src/features/media/media.service.js').MediaService;
  let PostsAgentTools: typeof import('./../src/features/posts/posts.agent-tools.js').PostsAgentTools;
  let withAudit: typeof import('./../src/features/agent/with-audit.js').withAudit;
  let AuditLogService: typeof import('./../src/features/audit-log/audit-log.service.js').AuditLogService;

  beforeAll(async () => {
    const { AppModule } = await import('./../src/app.module.js');
    ({ PostsAgentTools } = await import('./../src/features/posts/posts.agent-tools.js'));
    ({ withAudit } = await import('./../src/features/agent/with-audit.js'));
    ({ AuditLogService } = await import('./../src/features/audit-log/audit-log.service.js'));
    const { UsersService } = await import('./../src/features/users/users.service.js');
    const { MediaService } = await import('./../src/features/media/media.service.js');
    const { PrismaService } = await import('./../src/infrastructure/database/prisma.service.js');
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    usersService = app.get(UsersService);
    media = app.get(MediaService);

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

  async function loginAs(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return agent;
  }
  type Agent = Awaited<ReturnType<typeof loginAs>>;
  const upload = async (agent: Agent, data: Buffer) =>
    (await uploadMedia(app, agent, data, 'image/png')).body as { id: string; url: string; width: number | null; height: number | null };

  it('tải ảnh lên (web) và tạo từ buffer (đường Telegram) đều có width/height; tệp không đọc được kích thước vẫn nhận', async () => {
    const teacher = await loginAs(TEACHER);
    const web = await upload(teacher, png(900, 1600));
    expect([web.width, web.height]).toEqual([900, 1600]);
    const row = await prisma.media.findUniqueOrThrow({ where: { id: BigInt(web.id) } });
    expect([row.width, row.height]).toEqual([900, 1600]);

    const user = (await usersService.findAuthUserByEmail(TEACHER))!;
    const fromBuffer = await media.createFromBuffer(user, png(2000, 1000), { channel: 'telegram' });
    expect([fromBuffer.width, fromBuffer.height]).toEqual([2000, 1000]);

    // PNG không có IHDR: vẫn là PNG theo magic bytes, chỉ thiếu kích thước.
    const broken = await upload(teacher, Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(40, 1)]));
    expect([broken.width, broken.height]).toEqual([null, null]);
  });

  it('lưu bài bỏ width/height giả từ client; đọc bài (công khai, cổng) có kích thước thật mà CSDL không đổi, không thêm phiên bản', async () => {
    const teacher = await loginAs(TEACHER);
    const principal = await loginAs(PRINCIPAL);
    const tall = await upload(teacher, png(900, 1600));
    const wide = await upload(teacher, png(1600, 900));
    const content =
      `<p>Mở đầu</p><figure class="img img-auto"><img data-media-id="${tall.id}" width="10" height="10" alt="Ảnh dọc"></figure>` +
      `<figure class="gallery" data-layout="grid"><img data-media-id="${tall.id}" alt="1"><img data-media-id="${wide.id}" alt="2"></figure>`;
    const post = (await teacher.post('/posts').send({ title: `${TAG} ảnh dọc`, content, thumbnailMediaId: tall.id }).expect(201)).body as { id: string; slug: string };
    const saved = await prisma.post.findUniqueOrThrow({ where: { id: BigInt(post.id) } });
    expect(saved.content).not.toMatch(/<img[^>]*(width|height)=/);
    expect(saved.content).toContain('class="img img-auto"');

    await teacher.post(`/posts/${post.id}/submit`).expect(200);
    await principal.post(`/posts/${post.id}/approve`).send({}).expect(200);
    const before = await prisma.post.findUniqueOrThrow({ where: { id: BigInt(post.id) } });
    const revisions = await prisma.postRevision.count({ where: { postId: BigInt(post.id) } });

    const page = (await request(app.getHttpServer()).get(`/public/posts/${post.slug}`).expect(200)).body;
    expect(page.content).toMatch(new RegExp(`<img data-media-id="${tall.id}"[^>]* width="900" height="1600"`));
    expect(page.content).toMatch(new RegExp(`<img data-media-id="${wide.id}"[^>]* width="1600" height="900"`));
    expect([page.thumbnailWidth, page.thumbnailHeight]).toEqual([900, 1600]);

    // Người duyệt trong cổng thấy cùng bố cục với trang công khai.
    const manage = (await principal.get(`/posts/manage/${post.id}`).expect(200)).body;
    expect(manage.content).toContain('width="900" height="1600"');

    const after = await prisma.post.findUniqueOrThrow({ where: { id: BigInt(post.id) } });
    expect(after.content).toBe(before.content);
    expect(after.revisedAt).toEqual(before.revisedAt);
    expect(await prisma.postRevision.count({ where: { postId: BigInt(post.id) } })).toBe(revisions);

    // Danh sách bài và thư viện ảnh trả kích thước.
    const list = (await request(app.getHttpServer()).get('/public/posts').query({ q: TAG }).expect(200)).body as {
      items: { id: string; thumbnailWidth: number | null; thumbnailHeight: number | null }[];
    };
    const item = list.items.find((p) => p.id === post.id)!;
    expect([item.thumbnailWidth, item.thumbnailHeight]).toEqual([900, 1600]);
    const gallery = (await request(app.getHttpServer()).get('/public/gallery').expect(200)).body as { mediaId: string; width: number | null; height: number | null }[];
    const photo = gallery.find((g) => g.mediaId === wide.id);
    expect(photo && [photo.width, photo.height]).toEqual([1600, 900]);
  });

  it('AI tạo bài (tool, không gọi Claude) với một ảnh gửi kèm → khối img-auto; ảnh dọc được mô tả cho agent', async () => {
    const user = (await usersService.findAuthUserByEmail(TEACHER))!;
    const photo = await media.createFromBuffer(user, png(900, 1600), { channel: 'telegram' });
    const ctx = { user, channel: 'telegram' as const, usedMediaIds: [] as string[] };
    const tools = app.get(PostsAgentTools).buildTools(ctx).map((t) => withAudit(t, ctx, app.get(AuditLogService)));
    const tool = tools.find((t) => t.name === 'create_post_with_media')!;
    const res = (await (tool.handler as (a: unknown, e: unknown) => Promise<ToolResult>)(
      { title: `${TAG} bài từ Telegram`, content: '<p>Học sinh đọc sách.</p>', mediaIds: [photo.id] },
      {},
    )) as ToolResult;
    expect(res.isError).toBeFalsy();
    const { id } = JSON.parse(res.content[0].text ?? '{}') as { id: string };
    const saved = await prisma.post.findUniqueOrThrow({ where: { id: BigInt(id) } });
    expect(saved.content).toContain(`<figure class="img img-auto"><img data-media-id="${photo.id}"`);

    const { buildSystemPrompt } = await import('./../src/features/agent/prompts/system-prompt.js');
    const prompt = buildSystemPrompt({
      user,
      channel: 'telegram',
      attachments: [{ mediaId: photo.id, kind: 'IMAGE', size: 100, name: 'anh.png', shape: 'tall' }],
    });
    expect(prompt).toContain(`mediaId ${photo.id}: ảnh "anh.png" (0.0 MB), ảnh rất dọc`);
  });
});
