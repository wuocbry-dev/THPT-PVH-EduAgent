// F01–F07 – API cho website công khai và liên hệ. Cần PostgreSQL đã migrate + seed.
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { MP4, PNG, uploadMedia } from './media-helper.js';
import { resetLimits } from './reset-limits.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const EDITOR = 'bientap@pvh.edu.vn';
const ADMIN = 'admin@pvh.edu.vn';
const SECRET = 'bi-mat-revalidate-test-0123456789';

const TAG = `F01-${Date.now()}`;
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

describe('Website công khai & liên hệ (F01–F07, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  // Máy chủ giả đóng vai website Next.js nhận lời gọi revalidate.
  let web: Server;
  const revalidations: { secret: string | undefined; tags: string[] }[] = [];
  const KEYS = ['WEB_ORIGIN', 'REVALIDATE_SECRET', 'UPLOAD_DIR'] as const;
  const saved = Object.fromEntries(KEYS.map((k) => [k, process.env[k]]));
  const uploadDir = mkdtempSync(join(tmpdir(), 'pvh-uploads-'));

  beforeAll(async () => {
    web = createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        revalidations.push({
          secret: req.headers['x-revalidate-secret'] as string | undefined,
          tags: (JSON.parse(body || '{}') as { tags: string[] }).tags,
        });
        res.writeHead(200).end('{}');
      });
    });
    await new Promise<void>((ok) => web.listen(0, '127.0.0.1', ok));
    process.env.WEB_ORIGIN = `http://127.0.0.1:${(web.address() as AddressInfo).port}`;
    process.env.REVALIDATE_SECRET = SECRET;
    process.env.UPLOAD_DIR = uploadDir;
  });

  afterAll(async () => {
    await new Promise((ok) => web.close(ok));
    for (const k of KEYS) {
      if (saved[k] === undefined) delete process.env[k];
      else process.env[k] = saved[k];
    }
    rmSync(uploadDir, { recursive: true, force: true });
    const { PrismaClient } = await import('./../src/generated/prisma/client.js');
    const { createPgAdapter } = await import(
      './../src/infrastructure/database/pg-adapter.js'
    );
    const db = new PrismaClient({ adapter: createPgAdapter(process.env.DATABASE_URL) });
    try {
      await withHistoryPurge(db, (tx) => tx.post.deleteMany({ where: { title: { startsWith: TAG } } }));
      await db.category.deleteMany({ where: { name: { startsWith: TAG } } });
      await db.contact.deleteMany({ where: { subject: { startsWith: TAG } } });
      await db.systemSetting.deleteMany({ where: { key: `${TAG}.secret` } });
    } finally {
      await db.$disconnect();
    }
  });

  beforeEach(async () => {
    // Import sau khi đặt biến môi trường: ConfigModule đọc chúng ngay khi AppModule được nạp.
    const { AppModule } = await import('./../src/app.module.js');
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    await resetLimits(app);
    prisma = app.get(PrismaService);
  });

  afterEach(async () => {
    await app.close();
  });

  async function loginAs(email: string) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ email, password: PASSWORD }).expect(200);
    return agent;
  }
  type Agent = Awaited<ReturnType<typeof loginAs>>;
  const http = () => request(app.getHttpServer());

  // Tạo bài và đưa tới trạng thái mong muốn (biên tập viên tự gửi duyệt và duyệt).
  async function createPost(
    editor: Agent,
    name: string,
    to: 'DRAFT' | 'PENDING_REVIEW' | 'SCHEDULED' | 'PUBLISHED' | 'ARCHIVED',
    extra: object = {},
  ) {
    const post = (
      await editor
        .post('/posts')
        .send({
          title: `${TAG} ${name}`,
          content: '<p>Nội dung công khai của bài viết</p>',
          ...extra,
        })
        .expect(201)
    ).body as { id: string; slug: string };
    if (to === 'DRAFT') return post;
    await editor.post(`/posts/${post.id}/submit`).expect(200);
    if (to === 'PENDING_REVIEW') return post;
    if (to === 'SCHEDULED') {
      await editor.post(`/posts/${post.id}/approve`).send({ publishAt: inHours(24) }).expect(200);
      return post;
    }
    await editor.post(`/posts/${post.id}/approve`).send({}).expect(200);
    if (to === 'ARCHIVED') await editor.post(`/posts/${post.id}/unpublish`).expect(200);
    return post;
  }

  describe('bài viết công khai', () => {
    it('danh sách chỉ trả bài đã đăng và không lộ thông tin nội bộ/cá nhân', async () => {
      const res = await http().get('/public/posts').expect(200);
      expect(res.body.items.length).toBeGreaterThan(0);
      const json = JSON.stringify(res.body);
      expect(json).not.toMatch(/@pvh\.edu\.vn|authorId|reviewerId|passwordHash|"status"|phone/);
      for (const item of res.body.items) {
        expect(item).toEqual(
          expect.objectContaining({ slug: expect.any(String), title: expect.any(String), excerpt: expect.any(String) }),
        );
      }
    });

    it('bài chưa PUBLISHED (nháp, chờ duyệt, hẹn giờ, đã gỡ) không truy cập được → 404', async () => {
      const editor = await loginAs(EDITOR);
      const draft = await createPost(editor, 'nháp', 'DRAFT');
      const pending = await createPost(editor, 'chờ duyệt', 'PENDING_REVIEW');
      const scheduled = await createPost(editor, 'hẹn giờ', 'SCHEDULED');
      const archived = await createPost(editor, 'đã gỡ', 'ARCHIVED');
      const live = await createPost(editor, 'đã đăng', 'PUBLISHED');

      for (const post of [draft, pending, scheduled, archived]) {
        await http().get(`/public/posts/${post.slug}`).expect(404);
      }
      await http().get('/public/posts/khong-co-bai-nay').expect(404);

      const detail = await http().get(`/public/posts/${live.slug}`).expect(200);
      expect(detail.body).toMatchObject({ slug: live.slug, title: `${TAG} đã đăng`, content: '<p>Nội dung công khai của bài viết</p>' });
      expect(detail.body.authorName).toBeTruthy();
      expect(JSON.stringify(detail.body)).not.toMatch(/authorId|@pvh\.edu\.vn/);

      // Cũng không xuất hiện trong danh sách công khai.
      const list = await http().get('/public/posts').query({ q: TAG, pageSize: 50 }).expect(200);
      expect(list.body.items.map((i: { slug: string }) => i.slug)).toEqual([live.slug]);
    });

    it('tìm kiếm, phân trang và lọc theo chuyên mục (gồm chuyên mục con)', async () => {
      const editor = await loginAs(EDITOR);
      const parent = (await editor.post('/categories').send({ name: `${TAG} Cha` }).expect(201)).body;
      const child = (
        await editor.post('/categories').send({ name: `${TAG} Con`, parentId: parent.id }).expect(201)
      ).body;
      await createPost(editor, 'tin con A', 'PUBLISHED', { categoryId: child.id });
      await createPost(editor, 'tin con B', 'PUBLISHED', { categoryId: child.id });
      await createPost(editor, 'tin cha', 'PUBLISHED', { categoryId: parent.id });

      const byParent = await http().get('/public/posts').query({ category: parent.slug }).expect(200);
      expect(byParent.body.total).toBe(3);
      const byChild = await http().get('/public/posts').query({ category: child.slug }).expect(200);
      expect(byChild.body.total).toBe(2);
      expect(byChild.body.items[0].categoryName).toBe(`${TAG} Con`);
      expect((await http().get('/public/posts').query({ category: 'khong-co' }).expect(200)).body.total).toBe(0);

      const page1 = await http().get('/public/posts').query({ category: parent.slug, pageSize: 2 }).expect(200);
      const page2 = await http().get('/public/posts').query({ category: parent.slug, pageSize: 2, page: 2 }).expect(200);
      expect(page1.body.items).toHaveLength(2);
      expect(page2.body.items).toHaveLength(1);
      expect(page1.body.total).toBe(3);

      const search = await http().get('/public/posts').query({ q: `${TAG} TIN CON a` }).expect(200);
      expect(search.body.items.map((i: { title: string }) => i.title)).toEqual([`${TAG} tin con A`]);
      expect((await http().get('/public/posts').query({ q: `${TAG}-khong-ton-tai` }).expect(200)).body.total).toBe(0);

      await http().get('/public/posts').query({ pageSize: 1000 }).expect(400);
      await http().get('/public/posts').query({ category: 'Sai Định Dạng!' }).expect(400);
    });

    it('lượt xem: tăng một lần mỗi IP, không tăng với bài chưa đăng', async () => {
      const editor = await loginAs(EDITOR);
      const live = await createPost(editor, 'lượt xem', 'PUBLISHED');
      const draft = await createPost(editor, 'lượt xem nháp', 'DRAFT');

      const before = (await http().get(`/public/posts/${live.slug}`)).body.viewCount as number;
      await http().post(`/public/posts/${live.slug}/view`).expect(204);
      await http().post(`/public/posts/${live.slug}/view`).expect(204);
      const after = (await http().get(`/public/posts/${live.slug}`)).body.viewCount as number;
      expect(after).toBe(before + 1);

      await http().post(`/public/posts/${draft.slug}/view`).expect(204);
      expect(
        (await prisma.post.findUniqueOrThrow({ where: { slug: draft.slug } })).viewCount,
      ).toBe(0);
    });

    it('tuyển sinh, cấu hình công khai (chỉ khóa cho phép), thư viện ảnh của bài đã đăng', async () => {
      const admission = await http().get('/public/admission').expect(200);
      expect(admission.body[0]).toMatchObject({ schoolYear: '2026-2027', quota: 810, benchmarkNv1: 16 });

      await prisma.systemSetting.upsert({
        where: { key: `${TAG}.secret` },
        update: {},
        create: { key: `${TAG}.secret`, value: 'khong-duoc-lo' },
      });
      const settings = await http().get('/public/settings').expect(200);
      expect(settings.body['school.name']).toBe('Trường THPT Phan Văn Hớn');
      expect(JSON.stringify(settings.body)).not.toContain('khong-duoc-lo');

      const editor = await loginAs(EDITOR);
      const upload = async () => (await uploadMedia(app, editor, PNG, 'image/png')).body.url as string;
      const publicImage = await upload();
      const draftImage = await upload();
      const live = await createPost(editor, 'thư viện', 'PUBLISHED', { thumbnailUrl: publicImage });
      await createPost(editor, 'thư viện nháp', 'DRAFT', { thumbnailUrl: draftImage });

      const gallery = await http().get('/public/gallery').expect(200);
      const urls = gallery.body.map((g: { url: string }) => g.url);
      expect(urls).toContain(publicImage);
      expect(urls).not.toContain(draftImage);
      expect(gallery.body.find((g: { url: string }) => g.url === publicImage)).toMatchObject({
        postSlug: live.slug,
        kind: 'IMAGE',
      });

      // Video chèn trong bài đã đăng cũng có trong thư viện; video của bài nháp thì không.
      const video = (await uploadMedia(app, editor, MP4, 'video/mp4')).body.url as string;
      const draftVideo = (await uploadMedia(app, editor, MP4, 'video/mp4')).body.url as string;
      const withVideo = await createPost(editor, 'thư viện video', 'PUBLISHED', {
        content: `<p>Có video</p><video src="${video}" controls></video>`,
      });
      await createPost(editor, 'thư viện video nháp', 'DRAFT', { content: `<p>Nháp</p><video src="${draftVideo}"></video>` });
      const after = await http().get('/public/gallery').expect(200);
      expect(after.body.find((g: { url: string }) => g.url === video)).toMatchObject({
        postSlug: withVideo.slug,
        kind: 'VIDEO',
      });
      expect(after.body.some((g: { url: string }) => g.url === draftVideo)).toBe(false);
    });

    it('ảnh banner trang chủ: chỉ nhận ảnh của bài đã đăng, API công khai trả URL (không lộ mã media)', async () => {
      const editor = await loginAs(EDITOR);
      const admin = await loginAs(ADMIN);
      const live = (await uploadMedia(app, editor, PNG, 'image/png')).body as { id: string; url: string };
      const draft = (await uploadMedia(app, editor, PNG, 'image/png')).body as { id: string; url: string };
      await createPost(editor, 'banner', 'PUBLISHED', { thumbnailUrl: live.url });
      await createPost(editor, 'banner nháp', 'DRAFT', { thumbnailUrl: draft.url });

      // Thư viện ảnh trả mã media để trang Cấu hình chọn được.
      const gallery = await http().get('/public/gallery').expect(200);
      expect(gallery.body.find((g: { url: string }) => g.url === live.url)).toMatchObject({ mediaId: live.id });

      try {
        await admin.patch('/settings').send({ 'site.hero_media_id': draft.id }).expect(400);
        await admin.patch('/settings').send({ 'site.hero_media_id': 'khong-phai-so' }).expect(400);
        await admin.patch('/settings').send({ 'site.hero_media_id': '999999999999' }).expect(400);
        // Biên tập viên không có setting:manage.
        await editor.patch('/settings').send({ 'site.hero_media_id': live.id }).expect(403);

        await admin.patch('/settings').send({ 'site.hero_media_id': live.id }).expect(200);
        const pub = (await http().get('/public/settings').expect(200)).body;
        expect(pub['site.hero_image_url']).toBe(live.url);
        expect(pub).not.toHaveProperty('site.hero_media_id');
      } finally {
        await admin.patch('/settings').send({ 'site.hero_media_id': '' });
      }
      expect((await http().get('/public/settings').expect(200)).body).not.toHaveProperty('site.hero_image_url');
    });
  });

  // Bước 49 – banner ảnh/video, khối trang chủ, số liệu và video công khai.
  describe('trang chủ: banner video, số liệu, video hoạt động', () => {
    const HOME_KEYS = [
      'site.hero_kind',
      'site.hero_video_id',
      'site.hero_layout',
      'site.hero_height',
      'site.hero_overlay',
      'site.hero_focus',
      'site.hero_zoom',
      'site.hero_badge',
      'site.hero_tagline',
      'site.home_sections',
    ];
    const clearHomeSettings = () => prisma.systemSetting.deleteMany({ where: { key: { in: HOME_KEYS } } });

    it('video banner: chỉ video của bài đã đăng, ≤ 20 MB; /public/settings trả URL + slug bài, gỡ bài thì mất', async () => {
      const editor = await loginAs(EDITOR);
      const admin = await loginAs(ADMIN);
      const video = (await uploadMedia(app, editor, MP4, 'video/mp4')).body as { id: string; url: string };
      const heavy = (await uploadMedia(app, editor, MP4, 'video/mp4')).body as { id: string; url: string };
      const draft = (await uploadMedia(app, editor, MP4, 'video/mp4')).body as { id: string; url: string };
      const image = (await uploadMedia(app, editor, PNG, 'image/png')).body as { id: string; url: string };
      const live = await createPost(editor, 'banner video', 'PUBLISHED', {
        content: `<p>Video</p><video src="${video.url}" controls></video><video src="${heavy.url}" controls></video>`,
        thumbnailUrl: image.url,
      });
      await createPost(editor, 'banner video nháp', 'DRAFT', { content: `<p>Nháp</p><video src="${draft.url}"></video>` });
      await prisma.media.update({ where: { id: BigInt(heavy.id) }, data: { size: 25 * 1024 * 1024 } });

      try {
        await admin.patch('/settings').send({ 'site.hero_video_id': draft.id }).expect(400);
        await admin.patch('/settings').send({ 'site.hero_video_id': image.id }).expect(400);
        const tooBig = await admin.patch('/settings').send({ 'site.hero_video_id': heavy.id }).expect(400);
        expect(tooBig.body.message).toContain('tối đa 20 MB');

        // Gallery trả dung lượng để ô chọn video báo quá nặng.
        const gallery = (await http().get('/public/gallery').expect(200)).body as { mediaId: string; size: number }[];
        expect(gallery.find((g) => g.mediaId === heavy.id)?.size).toBe(25 * 1024 * 1024);

        await admin.patch('/settings').send({ 'site.hero_kind': 'video', 'site.hero_video_id': video.id }).expect(200);
        const pub = (await http().get('/public/settings').expect(200)).body;
        expect(pub).toMatchObject({ 'site.hero_kind': 'video', 'site.hero_video_url': video.url, 'site.hero_video_post': live.slug });
        expect(Object.values(pub)).not.toContain(video.id);

        await editor.post(`/posts/${live.id}/unpublish`).expect(200);
        const after = (await http().get('/public/settings').expect(200)).body;
        expect(after).not.toHaveProperty('site.hero_video_url');
        expect(after).not.toHaveProperty('site.hero_video_post');
      } finally {
        await clearHomeSettings();
      }
    });

    it('tải ảnh/video từ máy lên cho banner: không cần bài viết; chỉ setting:manage; đang dùng thì không xoá được', async () => {
      const admin = await loginAs(ADMIN);
      const editor = await loginAs(EDITOR);
      const createdIds: string[] = [];
      // Luồng như trình duyệt: presign → PUT → complete.
      const upload = async (buffer: Buffer, mimeType: string) => {
        const presign = (await admin.post('/settings/media/presign').send({ mimeType, size: buffer.length }).expect(201)).body;
        createdIds.push(presign.id);
        await http().put(presign.uploadUrl).set(presign.headers).send(buffer).expect(204);
        return presign.id as string;
      };
      const complete = (id: string) => admin.post(`/settings/media/${id}/complete`);

      try {
        await editor.post('/settings/media/presign').send({ mimeType: 'image/png', size: PNG.length }).expect(403);
        await editor.get('/settings/media').expect(403);
        const heavy = await admin.post('/settings/media/presign').send({ mimeType: 'video/mp4', size: 21 * 1024 * 1024 }).expect(400);
        expect(heavy.body.message).toContain('tối đa 20 MB');
        await admin.post('/settings/media/presign').send({ mimeType: 'application/pdf', size: 1000 }).expect(400);

        const imageId = await upload(PNG, 'image/png');
        // Chưa hoàn tất kiểm tra thì chưa dùng làm banner được.
        await admin.patch('/settings').send({ 'site.hero_media_id': imageId }).expect(400);
        const image = (await complete(imageId).expect(200)).body as { mediaId: string; url: string };
        const videoId = await upload(MP4, 'video/mp4');
        const video = (await complete(videoId).expect(200)).body as { mediaId: string; url: string };
        // Nội dung không đúng loại khai báo bị từ chối và xoá.
        await complete(await upload(PNG, 'image/jpeg')).expect(400);
        // Media thường (của bài) không hoàn tất qua đường này.
        const normal = (await editor.post('/media/presign').send({ filename: 'a.png', mimeType: 'image/png', size: PNG.length }).expect(201)).body;
        createdIds.push(normal.id);
        await complete(normal.id).expect(404);

        await admin
          .patch('/settings')
          .send({ 'site.hero_kind': 'video', 'site.hero_media_id': imageId, 'site.hero_video_id': videoId })
          .expect(200);
        const pub = (await http().get('/public/settings').expect(200)).body;
        expect(pub).toMatchObject({ 'site.hero_image_url': image.url, 'site.hero_video_url': video.url });
        expect(pub).not.toHaveProperty('site.hero_video_post');

        // Không lẫn vào thư viện media của người soạn bài, không dùng/xoá được ở đó.
        const library = (await editor.get('/media').expect(200)).body as { id: string }[];
        expect(library.some((m) => m.id === imageId || m.id === videoId)).toBe(false);
        await editor
          .post('/posts')
          .send({ title: `${TAG} dùng ảnh banner`, content: `<img data-media-id="${imageId}">` })
          .expect(400);
        await editor.delete(`/media/${imageId}`).expect(409);

        const list = (await admin.get('/settings/media').expect(200)).body as { mediaId: string; inUse: boolean }[];
        expect(list.find((m) => m.mediaId === imageId)?.inUse).toBe(true);
        await editor.delete(`/settings/media/${imageId}`).expect(403);
        await admin.delete(`/settings/media/${imageId}`).expect(409);

        await admin.patch('/settings').send({ 'site.hero_media_id': '', 'site.hero_video_id': '' }).expect(200);
        await admin.delete(`/settings/media/${imageId}`).expect(204);
        await admin.patch('/settings').send({ 'site.hero_media_id': imageId }).expect(400);
      } finally {
        await clearHomeSettings();
        await prisma.systemSetting.deleteMany({ where: { key: 'site.hero_media_id' } });
        await prisma.media.deleteMany({ where: { id: { in: createdIds.map((id) => BigInt(id)) } } });
      }
    });

    it('khoá mới: zod chặn giá trị sai; chưa cấu hình thì /public/settings trả mặc định', async () => {
      const admin = await loginAs(ADMIN);
      try {
        await clearHomeSettings();
        const defaults = (await http().get('/public/settings').expect(200)).body;
        expect(defaults).toMatchObject({
          'site.hero_kind': 'image',
          'site.hero_layout': 'full',
          'site.hero_height': 'medium',
          'site.hero_overlay': 'none',
          'site.hero_focus': '50,50',
          'site.hero_zoom': '100',
          'site.home_sections': '',
        });
        for (const bad of [
          { 'site.hero_kind': 'gif' },
          { 'site.hero_layout': 'wide' },
          { 'site.hero_height': 'huge' },
          { 'site.hero_overlay': 'dam' },
          { 'site.hero_focus': '101,20' },
          { 'site.hero_focus': '50' },
          { 'site.hero_zoom': '99' },
          { 'site.hero_zoom': '301' },
          { 'site.hero_badge': 'x'.repeat(41) },
          { 'site.hero_badge': '<b>Đậm</b>' },
          { 'site.hero_tagline': 'y'.repeat(201) },
          { 'site.home_sections': 'stats,khong-co' },
          { 'site.home_sections': 'stats,stats' },
          { 'site.hero_video_id': 'abc' },
        ]) {
          await admin.patch('/settings').send(bad).expect(400);
        }
        await admin
          .patch('/settings')
          .send({ 'site.hero_layout': 'contained', 'site.hero_focus': '30,70', 'site.hero_badge': 'Khai giảng 05/9', 'site.home_sections': 'news,stats' })
          .expect(200);
        const pub = (await http().get('/public/settings').expect(200)).body;
        expect(pub).toMatchObject({
          'site.hero_layout': 'contained',
          'site.hero_focus': '30,70',
          'site.hero_badge': 'Khai giảng 05/9',
          'site.home_sections': 'news,stats',
        });
        await admin.patch('/settings').send({ 'site.home_sections': 'none' }).expect(200);
      } finally {
        await clearHomeSettings();
      }
    });

    it('/public/stats chỉ có tổng số; học sinh đã nghỉ không được đếm', async () => {
      const keys = (body: object) => Object.keys(body).sort((a, b) => a.localeCompare(b));
      const before = (await http().get('/public/stats').expect(200)).body as Record<string, number>;
      expect(keys(before)).toEqual(['classes', 'libraryItems', 'students', 'upcomingEvents']);
      for (const v of Object.values(before)) expect(typeof v).toBe('number');

      const enrollment = await prisma.classEnrollment.findFirstOrThrow({
        where: { status: 'STUDYING', class: { schoolYear: { isCurrent: true } }, student: { user: { status: { not: 'LOCKED' } } } },
      });
      await prisma.classEnrollment.update({ where: { id: enrollment.id }, data: { status: 'DROPPED', leftAt: new Date() } });
      try {
        const after = (await http().get('/public/stats').expect(200)).body as Record<string, number>;
        expect(after.students).toBe(before.students! - 1);
      } finally {
        await prisma.classEnrollment.update({ where: { id: enrollment.id }, data: { status: 'STUDYING', leftAt: null } });
      }
    });

    it('/public/videos: video trong kho và YouTube của bài đã đăng, bài nháp không lọt, không URL ngoài', async () => {
      const editor = await loginAs(EDITOR);
      const video = (await uploadMedia(app, editor, MP4, 'video/mp4')).body as { url: string };
      const draftVideo = (await uploadMedia(app, editor, MP4, 'video/mp4')).body as { url: string };
      const live = await createPost(editor, 'video hoạt động', 'PUBLISHED', {
        content: `<p>Hoạt động</p><video src="${video.url}" controls></video><div class="embed-youtube" data-youtube-id="aBcDeFgHiJ1"></div>`,
      });
      await createPost(editor, 'video hoạt động nháp', 'DRAFT', {
        content: `<p>Nháp</p><video src="${draftVideo.url}"></video><div class="embed-youtube" data-youtube-id="zYxWvUtSrQ9"></div>`,
      });
      const list = (await http().get('/public/videos').expect(200)).body as Record<string, string>[];
      expect(list.length).toBeLessThanOrEqual(8);
      expect(list).toContainEqual({ kind: 'FILE', url: video.url, postSlug: live.slug, postTitle: `${TAG} video hoạt động` });
      expect(list).toContainEqual({ kind: 'YOUTUBE', youtubeId: 'aBcDeFgHiJ1', postSlug: live.slug, postTitle: `${TAG} video hoạt động` });
      const text = JSON.stringify(list);
      expect(text).not.toContain(draftVideo.url);
      expect(text).not.toContain('zYxWvUtSrQ9');
      expect(text).not.toContain('youtube.com');
    });
  });

  describe('revalidate cache của web', () => {
    it('đăng, gỡ bài và đổi chuyên mục thì API gọi web kèm bí mật chung', async () => {
      const editor = await loginAs(EDITOR);
      revalidations.length = 0;

      const post = await createPost(editor, 'revalidate', 'PUBLISHED');
      expect(revalidations).toEqual([{ secret: SECRET, tags: ['posts'] }]);

      await editor.post(`/posts/${post.id}/unpublish`).expect(200);
      expect(revalidations).toHaveLength(2);

      await editor.post('/categories').send({ name: `${TAG} Revalidate` }).expect(201);
      expect(revalidations.at(-1)).toEqual({ secret: SECRET, tags: ['categories', 'posts'] });
    });
  });

  // Liên hệ (F07): xem test/contacts.e2e-spec.ts (bước 37: token form, giới hạn, trả lời qua email).
});
