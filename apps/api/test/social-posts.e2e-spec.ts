// Bước 54 – soạn, hẹn, đăng bài mạng xã hội (driver memory, không bao giờ gọi Facebook; không gọi Claude).
// Hàng đợi: test gọi thẳng SocialPublisherService.sweep/publishTarget với giờ giả. Dữ liệu tạo được dọn khi xong.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { SocialPostDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { vi } from 'vitest';
import { AppModule } from './../src/app.module.js';
import type { AuthUser } from './../src/common/types/auth-user.js';
import { AgentActionsService } from './../src/features/agent-actions/agent-actions.service.js';
import { AgentPlansService } from './../src/features/agent-plans/agent-plans.service.js';
import { AgentService } from './../src/features/agent/agent.service.js';
import { MonitoringAlertsService } from './../src/features/monitoring/monitoring-alerts.service.js';
import { PostsService } from './../src/features/posts/posts.service.js';
import { SettingsService } from './../src/features/settings/settings.service.js';
import { MemorySocialChannel } from './../src/features/social/channels/memory.channel.js';
import { SOCIAL_CHANNEL, UNCERTAIN_MESSAGE } from './../src/features/social/channels/social-channel.js';
import { SocialPublisherService } from './../src/features/social/social-publisher.service.js';
import { SocialConfirmAgentTools } from './../src/features/social/social.agent-tools.js';
import { encryptToken, parseTokenKey } from './../src/features/social/social-crypto.js';
import { UsersService } from './../src/features/users/users.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const RUN = Date.now().toString(36);
const startedAt = new Date(Date.now() - 1000);
const vnDay = (d = new Date()) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(0, 10);
const inMinutes = (m: number) => new Date(Date.now() + m * 60_000).toISOString();

type Agent = ReturnType<typeof request.agent>;

describe('Bài mạng xã hội: soạn, hẹn, đăng đúng giờ (bước 54, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let channel: MemorySocialChannel;
  let publisher: SocialPublisherService;
  let limits: RateLimitService;
  let principal: Agent;
  let principalAuth: AuthUser;
  let overrides: Record<string, string> = {};
  const postIds: bigint[] = [];
  const eventIds: bigint[] = [];
  const key = parseTokenKey(process.env.SOCIAL_TOKEN_KEY!);

  async function loginAs(email: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: email, password: PASSWORD }).expect(200);
    return agent;
  }

  async function webPost(status: 'PUBLISHED' | 'DRAFT' = 'PUBLISHED'): Promise<string> {
    const n = postIds.length + 1;
    const p = await prisma.post.create({
      data: {
        title: `Bài chia sẻ ${RUN} ${n}`,
        slug: `mxh-${RUN}-${n}`,
        content: '<p>Lễ khai giảng năm học mới diễn ra trang trọng.</p>',
        status,
        publishedAt: status === 'PUBLISHED' ? new Date() : null,
        authorId: BigInt(principalAuth.id),
      },
    });
    postIds.push(p.id);
    return p.id.toString();
  }

  async function card(headline = 'Lễ khai giảng năm học mới'): Promise<string> {
    const res = await principal.post('/social/cards').send({ template: 'notice', fields: { headline } }).expect(201);
    return res.body.mediaId as string;
  }

  async function draft(postId: string, channels: ('FACEBOOK' | 'ZALO')[] = ['FACEBOOK']): Promise<SocialPostDto> {
    const cardMediaId = await card(); // dựng trước: không lồng hai request supertest
    const res = await principal
      .post('/social/posts')
      .send({
        source: { kind: 'POST', postId },
        channels,
        facebookText: 'Sáng nay trường tổ chức lễ khai giảng 🎉',
        zaloTitle: channels.includes('ZALO') ? 'Lễ khai giảng' : null,
        zaloText: channels.includes('ZALO') ? 'Sáng nay trường tổ chức lễ khai giảng.' : null,
        template: 'notice',
        cardFields: { headline: 'Lễ khai giảng năm học mới' },
        cardMediaId,
      })
      .expect(201);
    return res.body as SocialPostDto;
  }

  // Hẹn 10 phút sau rồi kéo giờ hẹn về quá khứ để lượt quét coi là tới giờ.
  async function scheduleDue(id: string, minutesAgo = 1): Promise<void> {
    await principal.post(`/social/posts/${id}/schedule`).send({ publishAt: inMinutes(10) }).expect(200);
    await prisma.socialPost.update({ where: { id: BigInt(id) }, data: { publishAt: new Date(Date.now() - minutesAgo * 60_000) } });
  }

  const targets = async (id: string) =>
    Object.fromEntries((await prisma.socialPostTarget.findMany({ where: { socialPostId: BigInt(id) } })).map((t) => [t.channel, t]));
  const status = async (id: string) => (await prisma.socialPost.findUniqueOrThrow({ where: { id: BigInt(id) } })).status;

  async function connectFacebook(token = 'page-ok'): Promise<void> {
    await prisma.socialAccount.upsert({
      where: { channel: 'FACEBOOK' },
      create: { channel: 'FACEBOOK', externalId: '123456789', name: 'Fanpage thử', tokenEnc: Uint8Array.from(encryptToken(token, key)), connectedBy: BigInt(principalAuth.id) },
      update: { status: 'ACTIVE', lastError: null, tokenEnc: Uint8Array.from(encryptToken(token, key)) },
    });
  }

  async function resetDayCounters(): Promise<void> {
    for (const c of ['FACEBOOK', 'ZALO']) await limits.reset('social-day', `${c}:${vnDay()}`);
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    channel = app.get(SOCIAL_CHANNEL);
    expect(channel).toBeInstanceOf(MemorySocialChannel);
    publisher = app.get(SocialPublisherService);
    limits = app.get(RateLimitService);
    principalAuth = (await app.get(UsersService).findAuthUserByEmail(PRINCIPAL))!;
    principal = await loginAs(PRINCIPAL);
    for (const name of ['social-card', 'social-ai']) await limits.reset(name, principalAuth.id);
    await resetDayCounters();
    await prisma.socialAccount.deleteMany({});
    await connectFacebook();
    // Tắt worker của hàng đợi `social` (lượt quét định kỳ mỗi phút): test tự gọi sweep với giờ giả, không để hai bên tranh nhau.
    await publisher.onModuleDestroy();
  });

  beforeEach(() => {
    channel.reset();
    overrides = { 'social.enabled': 'true', 'social.zalo_manual': 'true', 'social.daily_max': '5', 'social.late_max_minutes': '120', 'social.hashtags': '' };
    const settings = app.get(SettingsService);
    const original = settings.effective.bind(settings);
    vi.spyOn(settings, 'effective').mockImplementation(async (k) => (k in overrides ? overrides[k]! : original(k)));
  });

  afterEach(() => vi.restoreAllMocks());

  afterAll(async () => {
    const social = await prisma.socialPost.findMany({ where: { createdAt: { gte: startedAt } }, select: { id: true, cardMediaId: true } });
    await prisma.socialPost.deleteMany({ where: { id: { in: social.map((s) => s.id) } } });
    const cards = social.flatMap((s) => (s.cardMediaId ? [s.cardMediaId] : []));
    await prisma.media.deleteMany({ where: { OR: [{ id: { in: cards } }, { uploadedBy: BigInt(principalAuth.id), createdAt: { gte: startedAt }, postId: null }] } });
    await withHistoryPurge(prisma, (tx) => tx.post.deleteMany({ where: { OR: [{ id: { in: postIds } }, { createdAt: { gte: startedAt }, title: { contains: RUN } }] } }));
    if (eventIds.length) await prisma.event.deleteMany({ where: { id: { in: eventIds } } });
    await prisma.agentAction.deleteMany({ where: { userId: BigInt(principalAuth.id), createdAt: { gte: startedAt } } });
    await prisma.notification.deleteMany({ where: { userId: BigInt(principalAuth.id), createdAt: { gte: startedAt } } });
    await prisma.socialAccount.deleteMany({});
    await prisma.systemAlert.deleteMany({ where: { kind: 'social_token' } });
    await prisma.auditLog.deleteMany({ where: { action: { startsWith: 'social.' }, createdAt: { gte: startedAt } } });
    await resetDayCounters();
    await app.close();
  });

  it('quyền: giáo viên, quản trị bị 403 trước khi đọc body/tìm bản ghi', async () => {
    for (const email of ['gv.toan@pvh.edu.vn', 'admin@pvh.edu.vn']) {
      const a = await loginAs(email);
      await a.get('/social/posts').expect(403);
      await a.post('/social/posts').send({}).expect(403);
      await a.post('/social/posts/ai-text').send({}).expect(403);
      await a.post('/social/posts/999999999/schedule').send({}).expect(403);
      await a.post('/social/posts/999999999/targets/zalo/done').send({}).expect(403);
    }
    await (await loginAs('bientap@pvh.edu.vn')).get('/social/posts').expect(200);
  });

  it('nguồn: bài nháp, sự kiện của lớp/khối, liên kết ngoài → 400; bài tự do cần gợi ý khi nhờ AI', async () => {
    const draftPost = await webPost('DRAFT');
    const base = { channels: ['FACEBOOK'], template: 'notice', cardFields: { headline: 'Tin' } };
    await principal.post('/social/posts').send({ ...base, source: { kind: 'POST', postId: draftPost } }).expect(400);
    const ev = await prisma.event.create({ data: { title: `Họp khối 11 ${RUN}`, startAt: new Date(), endAt: new Date(Date.now() + 3600_000), audience: 'GRADE', gradeId: (await prisma.grade.findUniqueOrThrow({ where: { level: 11 } })).id, createdBy: BigInt(principalAuth.id) } });
    eventIds.push(ev.id);
    await principal.post('/social/posts').send({ ...base, source: { kind: 'EVENT', eventId: ev.id.toString() } }).expect(400);
    const published = await webPost();
    const bad = await principal.post('/social/posts').send({ ...base, source: { kind: 'POST', postId: published }, facebookText: 'Đăng ký tại bit.ly/abc' }).expect(400);
    expect(bad.body.message).toContain('Chỉ gắn liên kết về website của trường');
    await principal.post('/social/posts/ai-text').send({ source: { kind: 'FREE' }, channels: ['FACEBOOK'] }).expect(400);
    await principal.post('/social/posts/ai-text').send({ source: { kind: 'EVENT', eventId: ev.id.toString() }, channels: ['FACEBOOK'] }).expect(400);
  });

  it('tới giờ: Facebook đăng đúng MỘT lần dù hai lượt quét chạy cùng lúc; Zalo nhắc đăng tay; chia sẻ lại phải xác nhận', async () => {
    const postId = await webPost();
    const sp = await draft(postId, ['FACEBOOK', 'ZALO']);
    expect(sp.status).toBe('DRAFT');
    await scheduleDue(sp.id);
    await Promise.all([publisher.sweep(), publisher.sweep()]);
    expect(channel.posts).toHaveLength(1);
    expect(channel.posts[0]!.photos).toBe(1);
    expect(channel.posts[0]!.message).toContain('khai giảng');
    const t = await targets(sp.id);
    expect(t.FACEBOOK).toMatchObject({ status: 'PUBLISHED', attempts: 1 });
    expect(t.FACEBOOK!.externalUrl).toMatch(/^https:\/\/www\.facebook\.com\//);
    expect(t.ZALO!.status).toBe('REMINDED');
    expect(await status(sp.id)).toBe('REMINDED');

    await principal.post(`/social/posts/${sp.id}/targets/zalo/done`).send({ url: 'https://example.com/x' }).expect(400);
    await principal.post(`/social/posts/${sp.id}/targets/zalo/done`).send({ url: 'https://zalo.me/abc' }).expect(200);
    expect(await status(sp.id)).toBe('PUBLISHED');
    const audits = await prisma.auditLog.findMany({ where: { action: { startsWith: 'social.' }, targetId: BigInt(sp.id) } });
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(['social.schedule', 'social.publish', 'social.manual_done']));
    expect(JSON.stringify(audits.map((a) => a.payload))).not.toContain('khai giảng 🎉');

    // Cùng bài web đã lên Facebook: hẹn lần nữa phải xác nhận chia sẻ lại.
    const again = await draft(postId);
    const reshare = await principal.post(`/social/posts/${again.id}/schedule`).send({ publishAt: inMinutes(10) }).expect(409);
    expect(reshare.body.code).toBe('SOCIAL_RESHARE_CONFIRM');
    await principal.post(`/social/posts/${again.id}/schedule`).send({ publishAt: inMinutes(10), confirmReshare: true }).expect(200);
    await principal.post(`/social/posts/${again.id}/cancel`).send({}).expect(200);
    expect(await status(again.id)).toBe('CANCELLED');

    // Trang soạn: thông tin nguồn + các lần đã chia sẻ bài này (mới nhất trước).
    const source = await principal.get(`/social/sources?kind=POST&id=${postId}`).expect(200);
    expect(source.body.source).toMatchObject({ kind: 'POST', id: postId });
    expect(source.body.shares.map((s: { id: string }) => s.id)).toEqual(expect.arrayContaining([sp.id, again.id]));
    expect(source.body.shares.find((s: { id: string }) => s.id === sp.id).targets).toEqual(
      expect.arrayContaining([expect.objectContaining({ channel: 'FACEBOOK', status: 'PUBLISHED' })]),
    );
    await principal.get('/social/sources?kind=POST').expect(400);
    await principal.get('/social/sources?kind=FREE').expect(200);
  });

  it('bài web bị gỡ → bài mạng xã hội đang hẹn bị huỷ và người hẹn được báo', async () => {
    const postId = await webPost();
    const sp = await draft(postId);
    await principal.post(`/social/posts/${sp.id}/schedule`).send({ publishAt: inMinutes(30) }).expect(200);
    await app.get(PostsService).transition(principalAuth, postId, 'unpublish', { reason: 'Gỡ thử' });
    expect(await status(sp.id)).toBe('CANCELLED');
    const user = await prisma.user.findUniqueOrThrow({ where: { id: BigInt(principalAuth.id) }, select: { telegramChatId: true } });
    if (!user.telegramChatId) {
      expect(await prisma.notification.count({ where: { userId: BigInt(principalAuth.id), title: { contains: `Đã huỷ bài mạng xã hội #${sp.id}` } } })).toBe(1);
    }
  });

  it('sự kiện nguồn bị xoá → bài đang hẹn bị huỷ, không thành bài tự do rồi vẫn đăng', async () => {
    await connectFacebook();
    const ev = await prisma.event.create({ data: { title: `Hội trại ${RUN}`, startAt: new Date(), endAt: new Date(Date.now() + 3600_000), audience: 'SCHOOL', createdBy: BigInt(principalAuth.id) } });
    eventIds.push(ev.id);
    const cardMediaId = await card('Hội trại');
    const res = await principal
      .post('/social/posts')
      .send({ source: { kind: 'EVENT', eventId: ev.id.toString() }, channels: ['FACEBOOK'], facebookText: 'Mời các em tham gia hội trại.', template: 'notice', cardFields: { headline: 'Hội trại' }, cardMediaId })
      .expect(201);
    expect(res.body.source).toMatchObject({ kind: 'EVENT', id: ev.id.toString() });
    await scheduleDue(res.body.id);
    await principal.delete(`/events/${ev.id}`).expect(204);
    await publisher.sweep();
    expect((await targets(res.body.id)).FACEBOOK).toMatchObject({ status: 'CANCELLED', externalId: null });
    expect((await principal.get(`/social/posts/${res.body.id}`).expect(200)).body).toMatchObject({ status: 'CANCELLED', cancelReason: 'Sự kiện nguồn đã bị xoá' });
  });

  it('bỏ qua có lý do: quá giờ, công tắc tắt, đủ số bài trong ngày', async () => {
    const late = await draft(await webPost());
    await scheduleDue(late.id, 180);
    await publisher.sweep();
    expect((await targets(late.id)).FACEBOOK).toMatchObject({ status: 'SKIPPED', lastError: expect.stringMatching(/Quá giờ/) });

    const off = await draft(await webPost());
    await scheduleDue(off.id);
    overrides['social.enabled'] = 'false';
    await publisher.sweep();
    expect((await targets(off.id)).FACEBOOK).toMatchObject({ status: 'SKIPPED', lastError: expect.stringMatching(/tắt/) });
    overrides['social.enabled'] = 'true';

    const full = await draft(await webPost());
    await scheduleDue(full.id);
    await limits.increment('social-day', `FACEBOOK:${vnDay()}`, 86_400, 5);
    await publisher.sweep();
    expect((await targets(full.id)).FACEBOOK).toMatchObject({ status: 'SKIPPED', lastError: expect.stringMatching(/5 bài/) });
    await resetDayCounters();
    expect(channel.posts).toHaveLength(0);
  });

  it('lỗi: tạm giới hạn → thử lại có giãn cách; không chắc đã lên → lỗi, KHÔNG thử lại; mã hỏng → cần kết nối lại + cảnh báo', async () => {
    const retry = await draft(await webPost());
    await scheduleDue(retry.id);
    channel.failNext = 'rate-limit';
    await publisher.sweep();
    expect((await targets(retry.id)).FACEBOOK).toMatchObject({ status: 'SCHEDULED', attempts: 1 });
    await publisher.sweep(); // chưa hết giãn cách
    expect(channel.posts).toHaveLength(0);
    await publisher.sweep(new Date(Date.now() + 31_000));
    expect((await targets(retry.id)).FACEBOOK).toMatchObject({ status: 'PUBLISHED', attempts: 2 });

    const unsure = await draft(await webPost());
    await scheduleDue(unsure.id);
    channel.failNext = 'timeout-after-send';
    await publisher.sweep();
    expect((await targets(unsure.id)).FACEBOOK).toMatchObject({ status: 'FAILED', lastError: UNCERTAIN_MESSAGE });
    await publisher.sweep(new Date(Date.now() + 10 * 60_000));
    expect(channel.posts).toHaveLength(2); // bài đã gửi một lần, không gửi lại

    const broken = await draft(await webPost());
    await scheduleDue(broken.id);
    await connectFacebook('page-invalid-expired');
    const alerts = app.get(MonitoringAlertsService);
    alerts.enabled = true; // e2e tắt cảnh báo mặc định (MONITORING_ENABLED=false)
    try {
      await publisher.sweep();
    } finally {
      alerts.enabled = false;
    }
    expect((await targets(broken.id)).FACEBOOK!.status).toBe('FAILED');
    expect((await prisma.socialAccount.findUniqueOrThrow({ where: { channel: 'FACEBOOK' } })).status).toBe('NEEDS_RECONNECT');
    expect(await prisma.systemAlert.count({ where: { kind: 'social_token', resolvedAt: null } })).toBe(1);
    // Fanpage cần kết nối lại: bài kế tiếp bị bỏ qua có lý do, không gọi Facebook.
    const next = await draft(await webPost());
    await principal.post(`/social/posts/${next.id}/schedule`).send({ publishAt: inMinutes(10) }).expect(400);
    await connectFacebook();
    await prisma.systemAlert.deleteMany({ where: { kind: 'social_token' } });
  });

  it('Trợ lý AI: hẹn đăng chỉ đề xuất, bấm Xác nhận mới hẹn; tắt thao tác nhạy cảm thì không có tool hẹn/huỷ', async () => {
    const sp = await draft(await webPost());
    const tool = app.get(SocialConfirmAgentTools).buildTools({ user: principalAuth, channel: 'web' }).find((t) => t.name === 'schedule_social_post')!;
    const res = (await tool.handler({ socialPostId: sp.id, publishAt: inMinutes(60), now: undefined }, {})) as { content: { text: string }[] };
    expect(res.content[0]!.text).toContain('PENDING_CONFIRMATION');
    expect(await status(sp.id)).toBe('DRAFT');
    const action = await prisma.agentAction.findFirstOrThrow({ where: { userId: BigInt(principalAuth.id), toolName: 'schedule_social_post', status: 'PENDING' }, orderBy: { id: 'desc' } });
    await app.get(AgentActionsService).confirm(principalAuth, action.id.toString(), 'web');
    expect(await status(sp.id)).toBe('SCHEDULED');

    const names = async () => (await app.get(AgentService).buildTools({ user: principalAuth, channel: 'web' })).map((t) => t.name);
    expect(await names()).toEqual(expect.arrayContaining(['draft_social_post', 'list_social_posts', 'schedule_social_post', 'cancel_social_post']));
    overrides['agent.sensitive_tools'] = 'false';
    const remaining = await names();
    expect(remaining).toEqual(expect.arrayContaining(['draft_social_post', 'list_social_posts']));
    for (const n of ['schedule_social_post', 'cancel_social_post']) expect(remaining).not.toContain(n);
  });

  it('kế hoạch: tạo bài → gửi duyệt → hẹn đăng web → chia sẻ Facebook, xác nhận một lần', async () => {
    const plans = app.get(AgentPlansService);
    const webAt = inMinutes(30);
    const socialAt = inMinutes(40);
    const { action, dropped } = await plans.propose(
      principalAuth,
      {
        title: 'Tin khai giảng',
        steps: [
          { kind: 'create_post_draft', title: `Khai giảng ${RUN}`, content: '<p>Lễ khai giảng năm học mới.</p>' },
          { kind: 'submit_post', postId: '{{buoc1.id}}' },
          { kind: 'schedule_post', postId: '{{buoc1.id}}', publishAt: webAt },
          { kind: 'share_to_social', postId: '{{buoc1.id}}', channels: ['FACEBOOK'], publishAt: socialAt, template: 'notice', headline: 'Lễ khai giảng', facebookText: 'Lễ khai giảng năm học mới 🎉' },
        ],
      },
      'web',
    );
    expect(dropped).toEqual([]);
    // Chia sẻ sớm hơn giờ đăng web → bị bỏ khỏi kế hoạch kèm lý do.
    const early = await plans.propose(
      principalAuth,
      {
        title: 'Sai giờ',
        steps: [
          { kind: 'create_post_draft', title: `Sai giờ ${RUN}`, content: '<p>x</p>' },
          { kind: 'submit_post', postId: '{{buoc1.id}}' },
          { kind: 'schedule_post', postId: '{{buoc1.id}}', publishAt: socialAt },
          { kind: 'share_to_social', postId: '{{buoc1.id}}', channels: ['FACEBOOK'], publishAt: webAt, template: 'notice', headline: 'x', facebookText: 'x' },
        ],
      },
      'web',
    );
    expect(early.dropped.map((d) => d.reason).join(' ')).toContain('không được sớm hơn giờ đăng bài trên website');

    await app.get(AgentActionsService).confirm(principalAuth, action!.id, 'web');
    const steps = await prisma.agentActionStep.findMany({ where: { actionId: BigInt(action!.id) }, orderBy: { position: 'asc' } });
    expect(steps.map((s) => s.status)).toEqual(['DONE', 'DONE', 'DONE', 'DONE']);
    const post = await prisma.post.findFirstOrThrow({ where: { title: `Khai giảng ${RUN}` } });
    postIds.push(post.id);
    expect(post.status).toBe('SCHEDULED');
    const social = await prisma.socialPost.findFirstOrThrow({ where: { postId: post.id }, include: { targets: true } });
    expect(social.status).toBe('SCHEDULED');
    expect(social.publishAt!.toISOString()).toBe(new Date(socialAt).toISOString());
  });
});
