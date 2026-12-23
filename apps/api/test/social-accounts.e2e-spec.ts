// Bước 54 – kết nối Fanpage (driver memory, không bao giờ gọi Facebook) và ảnh thẻ theo mẫu của trường.
// Mã truy cập chỉ nằm MÃ HOÁ trong CSDL: không có ở phản hồi API, audit_logs, system_errors. Dữ liệu tạo được dọn khi xong.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { SocialAccountsDto, SocialCardResultDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { MonitoringAlertsService } from './../src/features/monitoring/monitoring-alerts.service.js';
import { MemorySocialChannel } from './../src/features/social/channels/memory.channel.js';
import { SOCIAL_CHANNEL } from './../src/features/social/channels/social-channel.js';
import { encryptToken, parseTokenKey } from './../src/features/social/social-crypto.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';

const PASSWORD = 'Pvh@2026';
const ADMIN = 'admin@pvh.edu.vn';
const EDITOR = 'bientap@pvh.edu.vn';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const TEACHER = 'gv.toan@pvh.edu.vn';
const SECRET = `EAABsecretTokenForTest${Date.now()}`;
const startedAt = new Date();

type Agent = ReturnType<typeof request.agent>;

describe('Kết nối Fanpage và ảnh thẻ mạng xã hội (bước 54, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let channel: MemorySocialChannel;
  let admin: Agent;
  let adminId: string;
  const mediaIds: bigint[] = [];

  async function loginAs(email: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: email, password: PASSWORD }).expect(200);
    return agent;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    channel = app.get(SOCIAL_CHANNEL);
    expect(channel).toBeInstanceOf(MemorySocialChannel);
    admin = await loginAs(ADMIN);
    adminId = (await admin.get('/auth/me').expect(200)).body.id;
    const limits = app.get(RateLimitService);
    for (const name of ['social-connect', 'social-password', 'social-card']) await limits.reset(name, adminId);
  });

  afterAll(async () => {
    await prisma.socialAccount.deleteMany({});
    await prisma.systemAlert.deleteMany({ where: { kind: 'social_token' } });
    await prisma.auditLog.deleteMany({ where: { action: { startsWith: 'social.' }, createdAt: { gte: startedAt } } });
    if (mediaIds.length) await prisma.media.deleteMany({ where: { id: { in: mediaIds } } });
    await app.close();
  });

  it('kết nối: thiếu quyền 403 trước khi đọc body; sai mật khẩu 400; mã sai 400 không lưu; đúng thì không trả mã ở đâu cả', async () => {
    const editor = await loginAs(EDITOR);
    await editor.put('/social/accounts/facebook').send({ pageId: '123456789', token: SECRET, confirmPassword: PASSWORD }).expect(403);
    await editor.put('/social/accounts/facebook').send({}).expect(403);
    await (await loginAs(TEACHER)).get('/social/accounts').expect(403);

    const body = { pageId: '123456789', token: SECRET, confirmPassword: PASSWORD };
    await admin.put('/social/accounts/facebook').send({ ...body, confirmPassword: 'sai-mat-khau' }).expect(400);
    const bad = await admin.put('/social/accounts/facebook').send({ ...body, token: `invalid${SECRET}` }).expect(400);
    expect(bad.body.message).toBe('Mã không hợp lệ hoặc chưa được giao Fanpage này');
    expect(await prisma.socialAccount.count()).toBe(0);

    const ok = await admin.put('/social/accounts/facebook').send(body).expect(200);
    expect(ok.body).toMatchObject({ channel: 'FACEBOOK', name: 'Fanpage 123456789', status: 'ACTIVE' });
    const list = (await editor.get('/social/accounts').expect(200)).body as SocialAccountsDto;
    expect(list).toMatchObject({ keyConfigured: true, canManage: false });
    expect(list.accounts).toHaveLength(1);
    for (const text of [ok.text, JSON.stringify(list)]) {
      expect(text).not.toContain(SECRET);
      expect(text).not.toMatch(/token/i);
    }
    const row = await prisma.socialAccount.findUniqueOrThrow({ where: { channel: 'FACEBOOK' } });
    expect(Buffer.from(row.tokenEnc).includes(Buffer.from(SECRET))).toBe(false);
    const audits = await prisma.auditLog.findMany({ where: { createdAt: { gte: startedAt } } });
    const errors = await prisma.systemError.findMany({ where: { lastSeenAt: { gte: startedAt } } });
    expect(JSON.stringify(audits.map((a) => a.payload))).not.toContain(SECRET);
    expect(JSON.stringify(errors)).not.toContain(SECRET);
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(['social.account_connect']));
  });

  it('mã hỏng khi kiểm → cần kết nối lại + cảnh báo social_token; kết nối lại → đóng cảnh báo', async () => {
    const alerts = app.get(MonitoringAlertsService);
    alerts.enabled = true;
    try {
      const key = parseTokenKey(process.env.SOCIAL_TOKEN_KEY!);
      await prisma.socialAccount.update({ where: { channel: 'FACEBOOK' }, data: { tokenEnc: Uint8Array.from(encryptToken('page-invalid-expired', key)) } });
      const checked = await admin.post('/social/accounts/facebook/check').expect(200);
      expect(checked.body.status).toBe('NEEDS_RECONNECT');
      expect(await prisma.systemAlert.count({ where: { kind: 'social_token', resolvedAt: null } })).toBe(1);
      await admin.put('/social/accounts/facebook').send({ pageId: '123456789', token: SECRET, confirmPassword: PASSWORD }).expect(200);
      expect(await prisma.systemAlert.count({ where: { kind: 'social_token', resolvedAt: null } })).toBe(0);
    } finally {
      alerts.enabled = false;
    }
  });

  it('ảnh thẻ: BGH/biên tập vẽ được (JPEG 1080 × 1350, lưu như media); quản trị và giáo viên 403; tiêu đề quá dài 400', async () => {
    const principal = await loginAs(PRINCIPAL);
    const card = (await principal
      .post('/social/cards')
      .send({ template: 'notice', fields: { badge: 'Thông báo', headline: 'Lễ kỷ niệm ngày Nhà giáo Việt Nam 20/11', dateLabel: '20/11/2026' } })
      .expect(201)).body as SocialCardResultDto;
    mediaIds.push(BigInt(card.mediaId));
    expect(card).toMatchObject({ width: 1080, height: 1350 });
    expect(await prisma.media.findUniqueOrThrow({ where: { id: BigInt(card.mediaId) } })).toMatchObject({ mimeType: expect.stringMatching(/^image\//), status: 'READY', width: 1080 });
    await admin.post('/social/cards').send({ template: 'notice', fields: { headline: 'x' } }).expect(403);
    await (await loginAs(TEACHER)).post('/social/cards').send({ template: 'notice', fields: { headline: 'x' } }).expect(403);
    await principal.post('/social/cards').send({ template: 'news', fields: { headline: 'Cần ảnh' } }).expect(400); // mẫu Tin tức cần ảnh thật
    await principal.post('/social/cards').send({ template: 'notice', fields: { headline: 'x'.repeat(71) } }).expect(400);
  });

  it('ngắt kết nối: phải nhập lại mật khẩu', async () => {
    await admin.delete('/social/accounts/facebook').send({ confirmPassword: 'sai' }).expect(400);
    await admin.delete('/social/accounts/facebook').send({ confirmPassword: PASSWORD }).expect(204);
    expect(await prisma.socialAccount.count()).toBe(0);
    expect(channel.posts).toHaveLength(0);
  });
});
