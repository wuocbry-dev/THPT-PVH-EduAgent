// Bước 36 (P1) – BGH/biên tập sửa bài chờ duyệt, đã hẹn giờ, đã đăng mà không đổi trạng thái; phiên bản, so sánh, khôi phục;
// tác giả không tự sửa bài đã đăng; media trong phiên bản cũ được giữ. Cần PostgreSQL (CSDL test) và Redis.
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { PostDto, PostRevisionDiffDto, PostRevisionDto, PublicPostDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { MediaService } from './../src/features/media/media.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RevalidateService } from './../src/infrastructure/revalidate/revalidate.service.js';
import { PNG, uploadMedia } from './media-helper.js';
import { hasLogin } from '../src/features/users/user-emails.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const EDITOR = 'bientap@pvh.edu.vn';
const TEACHER = 'gv.toan@pvh.edu.vn';
const STUDENT = 'HSMAU01';
const ADMIN = 'admin@pvh.edu.vn';

const uploadDir = mkdtempSync(join(tmpdir(), 'pvh-uploads-'));
process.env.UPLOAD_DIR = uploadDir;
const TAG = `P36-${Date.now()}`;
const startedAt = new Date();

type Agent = ReturnType<typeof request.agent>;

describe('Sửa bài người khác, bài đã đăng, phiên bản (bước 36, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let editor: Agent;
  let teacher: Agent;
  let revalidated: string[];

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  // Bài của giáo viên đã được biên tập duyệt và đăng ngay.
  async function published(name: string, content = '<p>Lễ khai giảng ngày 5/9</p><p>Kính mời phụ huynh</p>'): Promise<PostDto> {
    const post = (await teacher.post('/posts').send({ title: `${TAG} ${name}`, content }).expect(201)).body as PostDto;
    await teacher.post(`/posts/${post.id}/submit`).expect(200);
    return (await editor.post(`/posts/${post.id}/approve`).send({}).expect(200)).body as PostDto;
  }

  beforeAll(async () => {
    const { AppModule } = await import('./../src/app.module.js');
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    revalidated = [];
    vi.spyOn(app.get(RevalidateService), 'revalidate').mockImplementation(async (tag: string) => {
      revalidated.push(tag);
    });
    editor = await loginAs(EDITOR);
    teacher = await loginAs(TEACHER);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    const posts = await prisma.post.findMany({ where: { title: { startsWith: TAG } }, select: { id: true } });
    await withHistoryPurge(prisma, (tx) => tx.post.deleteMany({ where: { id: { in: posts.map((p) => p.id) } } }));
    await prisma.notification.deleteMany({ where: { title: 'Bài viết đã được chỉnh sửa', createdAt: { gte: startedAt } } });
    await prisma.auditLog.deleteMany({ where: { action: 'post.revise', createdAt: { gte: startedAt } } });
    await app.close();
    rmSync(uploadDir, { recursive: true, force: true });
  });

  it('biên tập sửa bài đã đăng: trạng thái giữ nguyên, nội dung đổi (vẫn lọc nội dung độc hại), có phiên bản, cache làm mới, tác giả được báo', async () => {
    const post = await published('đã đăng');
    expect(post.status).toBe('PUBLISHED');
    expect(post.actions).toContain('revise'); // thao tác tính theo người xem (biên tập có post:edit:any)
    const before = revalidated.length;
    const res = await editor
      .patch(`/posts/${post.id}`)
      .send({ content: '<p>Lễ khai giảng ngày 6/9</p><p>Kính mời phụ huynh</p><script>alert(1)</script><img src="https://evil.example/x.png">', revisionNote: 'Sửa ngày' })
      .expect(200);
    const updated = res.body as PostDto;
    expect(updated.status).toBe('PUBLISHED');
    expect(updated.content).toContain('6/9');
    expect(updated.content).not.toMatch(/<script|evil\.example/);
    expect(updated.revisedAt).not.toBeNull();
    expect(revalidated.slice(before)).toContain('posts');

    const revisions = (await editor.get(`/posts/${post.id}/revisions`).expect(200)).body as PostRevisionDto[];
    expect(revisions.map((r) => [r.version, r.current, r.note])).toEqual([
      [2, true, 'Sửa ngày'],
      [1, false, null],
    ]);
    const note = await prisma.notification.findFirstOrThrow({ where: { title: 'Bài viết đã được chỉnh sửa', body: { contains: post.title } } });
    expect(note.channel).toBe('web');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'post.revise', targetId: BigInt(post.id) } });
    expect(JSON.stringify(audit.payload)).not.toContain('6/9');

    const pub = (await request(app.getHttpServer()).get(`/public/posts/${post.slug}`).expect(200)).body as PublicPostDto;
    expect(pub.revisedAt).not.toBeNull();
    expect(pub.content).toContain('6/9');
  });

  it('tác giả (giáo viên) không tự sửa hay khôi phục bài đã đăng; học sinh, ADMIN không xem được phiên bản', async () => {
    const post = await published('tác giả không sửa');
    const res = await teacher.patch(`/posts/${post.id}`).send({ content: '<p>Tác giả tự sửa</p>' }).expect(403);
    expect(res.body.message).toBeTruthy();
    await teacher.get(`/posts/${post.id}/revisions`).expect(200); // tác giả vẫn xem được lịch sử bài của mình
    await teacher.post(`/posts/${post.id}/revisions/1/restore`).expect(403);
    await (await loginAs(STUDENT)).get(`/posts/${post.id}/revisions`).expect(403);
    await (await loginAs(ADMIN)).get(`/posts/${post.id}/revisions`).expect(403);
  });

  it('so sánh hai phiên bản theo đoạn; khôi phục bản cũ tạo bản mới bằng nội dung cũ', async () => {
    const post = await published('so sánh');
    await editor.patch(`/posts/${post.id}`).send({ title: `${TAG} so sánh (sửa)`, content: '<p>Lễ khai giảng ngày 6/9</p><p>Kính mời phụ huynh</p>' }).expect(200);
    const diff = (await editor.get(`/posts/${post.id}/revisions/compare?from=1&to=2`).expect(200)).body as PostRevisionDiffDto;
    expect(diff.title).toEqual({ from: `${TAG} so sánh`, to: `${TAG} so sánh (sửa)` });
    expect(diff.blocks).toEqual([
      { kind: 'removed', text: 'Lễ khai giảng ngày 5/9' },
      { kind: 'added', text: 'Lễ khai giảng ngày 6/9' },
      { kind: 'same', text: 'Kính mời phụ huynh' },
    ]);
    const restored = (await editor.post(`/posts/${post.id}/revisions/1/restore`).expect(200)).body as PostDto;
    expect(restored.status).toBe('PUBLISHED');
    expect(restored.title).toBe(`${TAG} so sánh`);
    expect(restored.content).toContain('5/9');
    const revisions = (await editor.get(`/posts/${post.id}/revisions`).expect(200)).body as PostRevisionDto[];
    expect(revisions[0]).toMatchObject({ version: 3, note: 'Khôi phục bản 1', current: true });
    await editor.get(`/posts/${post.id}/revisions/compare?from=1&to=9`).expect(404);
  });

  it('người duyệt sửa bài chờ duyệt rồi duyệt luôn; tác giả sửa nháp cũng thêm phiên bản', async () => {
    const post = (await teacher.post('/posts').send({ title: `${TAG} chờ duyệt`, content: '<p>Bản đầu</p>' }).expect(201)).body as PostDto;
    await teacher.patch(`/posts/${post.id}`).send({ content: '<p>Tác giả sửa nháp</p>' }).expect(200);
    await teacher.post(`/posts/${post.id}/submit`).expect(200);
    const revised = (await editor.patch(`/posts/${post.id}`).send({ content: '<p>Người duyệt sửa lỗi chính tả</p>' }).expect(200)).body as PostDto;
    expect(revised.status).toBe('PENDING_REVIEW');
    expect(revised.revisedAt).toBeNull(); // chưa đăng: không hiện "Cập nhật lúc"
    const approved = (await editor.post(`/posts/${post.id}/approve`).send({}).expect(200)).body as PostDto;
    expect(approved.status).toBe('PUBLISHED');
    expect(approved.content).toContain('chính tả');
    expect(((await editor.get(`/posts/${post.id}/revisions`).expect(200)).body as PostRevisionDto[]).map((r) => r.version)).toEqual([3, 2, 1]);
  });

  it('phiên bản chỉ thêm: CSDL chặn sửa', async () => {
    const post = await published('chỉ thêm');
    await expect(prisma.postRevision.updateMany({ where: { postId: BigInt(post.id) }, data: { title: 'sửa lén' } })).rejects.toThrow();
  });

  it('job dọn media coi media còn được phiên bản bài tham chiếu là đang dùng', async () => {
    const post = await published('job dọn');
    const uploader = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin(TEACHER) } });
    const old = new Date(Date.now() - 3 * 60 * 60 * 1000);
    const mk = () => {
      const key = `${randomUUID()}.png`; // khoá đúng định dạng của kho
      return prisma.media.create({
        data: { storageKey: key, mimeType: 'image/png', size: 1, status: 'PENDING', uploadedBy: uploader.id, createdAt: old },
      });
    };
    const [kept, gone] = [await mk(), await mk()];
    await prisma.postRevision.create({
      data: { postId: BigInt(post.id), version: 99, title: 't', content: `<img data-media-id="${kept.id}">`, editorId: uploader.id },
    });
    await app.get(MediaService).cleanupStale(new Date());
    expect(await prisma.media.findUnique({ where: { id: kept.id } })).not.toBeNull();
    expect(await prisma.media.findUnique({ where: { id: gone.id } })).toBeNull();
    await prisma.media.delete({ where: { id: kept.id } });
  });

  it('media của phiên bản cũ đã bị xoá thì khôi phục báo rõ media nào, không âm thầm bỏ', async () => {
    const image = (await uploadMedia(app, teacher, PNG, 'image/png')).body as { id: string };
    const post = (await teacher
      .post('/posts')
      .send({ title: `${TAG} có ảnh`, content: `<p>Ảnh lễ</p><img data-media-id="${image.id}" alt="lễ">` })
      .expect(201)).body as PostDto;
    await teacher.patch(`/posts/${post.id}`).send({ content: '<p>Bỏ ảnh</p>' }).expect(200);
    // Bài nháp không còn dùng ảnh: tác giả xoá được (như trước); khôi phục bản 1 thì báo rõ ảnh đã mất.
    await teacher.delete(`/media/${image.id}`).expect(204);
    const lost = await teacher.post(`/posts/${post.id}/revisions/1/restore`).expect(400);
    expect(lost.body.message).toContain(`#${image.id}`);
    // Tác giả khôi phục được bài nháp của mình (bản 2 không có ảnh).
    await teacher.post(`/posts/${post.id}/revisions/2/restore`).expect(200);
  });
});
