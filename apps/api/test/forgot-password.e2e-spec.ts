// Bước 32 – quên mật khẩu gửi thật: email (MailService driver memory, không gọi SMTP), thêm Telegram nếu đã liên kết,
// link dùng một lần, không có token trong log/audit, giới hạn tần suất, mã học sinh không gửi gì và không tra bảng học sinh.
import { Logger } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { configureApp } from './../src/bootstrap/configure-app.js';
import { hashPassword } from './../src/features/auth/password.js';
import { TelegramBotService } from './../src/features/telegram/telegram-bot.service.js';
import { UsersService } from './../src/features/users/users.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { MailService } from './../src/infrastructure/mail/mail.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { resetLimits } from './reset-limits.js';

const PASSWORD = 'Pvh@2026';
const TEACHER = 'gv.toan@pvh.edu.vn';
const TAG = `e32-${Date.now()}`;

describe('Quên mật khẩu gửi thật (bước 32, e2e)', () => {
  let app: NestExpressApplication;
  let prisma: PrismaService;
  let mail: MailService;
  let limits: RateLimitService;
  const logged: string[] = [];
  const tempUsers: bigint[] = [];

  const forgot = (body: Record<string, string>) => request(app.getHttpServer()).post('/auth/forgot-password').send(body);
  const tokenOf = (text: string) => /token=([\w.-]+)/.exec(text)?.[1] ?? null;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication<NestExpressApplication>({ bodyParser: false });
    configureApp(app, { accessLog: false });
    await app.init();
    prisma = app.get(PrismaService);
    mail = app.get(MailService);
    limits = app.get(RateLimitService);
    expect(mail.driver).toBe('memory');
  });

  beforeEach(async () => {
    mail.sent.length = 0;
    logged.length = 0;
    // Ghi lại mọi dòng log để kiểm tra không có token/link.
    for (const level of ['log', 'warn', 'error', 'debug', 'verbose'] as const) {
      vi.spyOn(Logger.prototype, level).mockImplementation((...args: unknown[]) => {
        logged.push(args.map(String).join(' '));
      });
    }
    await resetLimits(app, ['forgot-ip', 'login']);
    for (const id of [TEACHER, 'GVMAU01', 'HSMAU01', `${TAG}@pvh.edu.vn`, 'khong-co@pvh.edu.vn']) await limits.reset('forgot-id', id);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { userId: { in: tempUsers } } });
    await prisma.refreshToken.deleteMany({ where: { userId: { in: tempUsers } } });
    await prisma.user.deleteMany({ where: { id: { in: tempUsers } } });
    await app.close();
  });

  it('email đúng: gửi đúng người nhận, link dùng một lần; log và audit không có token; phản hồi giống email không tồn tại', async () => {
    const ok = await forgot({ identifier: TEACHER }).expect(202);
    const missing = await forgot({ identifier: 'khong-co@pvh.edu.vn' }).expect(202);
    expect(ok.body).toEqual(missing.body);
    expect(ok.body.studentHint).toBe(false);

    expect(mail.sent).toHaveLength(1);
    const [msg] = mail.sent;
    expect(msg.to).toBe(TEACHER);
    expect(msg.subject).toContain('Đặt lại mật khẩu');
    expect(msg.text).toMatch(/hết hạn sau 30 phút/);
    expect(msg.text).toMatch(/Nếu không phải bạn yêu cầu/);
    const token = tokenOf(msg.text)!;
    expect(token).toBeTruthy();
    expect(msg.html).toContain('/dat-lai-mat-khau?token=');

    expect(logged.join('\n')).not.toContain(token);
    const audit = await prisma.auditLog.findFirst({ where: { action: 'auth.forgot_password' }, orderBy: { id: 'desc' } });
    expect(audit?.payload).toMatchObject({ params: { via: ['email'] } });
    expect(JSON.stringify(audit?.payload)).not.toContain(token.slice(0, 20));

    // Dùng link: đặt mật khẩu mới được; dùng lại lần hai thì 400.
    await request(app.getHttpServer()).post('/auth/reset-password').send({ token, newPassword: 'MatKhauMoi@32' }).expect(204);
    await request(app.getHttpServer()).post('/auth/reset-password').send({ token, newPassword: 'MatKhauKhac@32' }).expect(400);
    await request(app.getHttpServer()).post('/auth/login').send({ email: TEACHER, password: 'MatKhauMoi@32' }).expect(200);
    // Trả lại mật khẩu seed cho các test khác.
    const user = await prisma.user.findUniqueOrThrow({ where: { email: TEACHER } });
    await prisma.user.update({ where: { id: user.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
  });

  it('mã giáo viên có email: gửi tới email của giáo viên; trường `email` cũ vẫn dùng được', async () => {
    const res = await forgot({ identifier: 'gvmau01' }).expect(202);
    expect(res.body.studentHint).toBe(true);
    expect(mail.sent.map((m) => m.to)).toEqual([TEACHER]);
    await forgot({ email: TEACHER }).expect(202);
    expect(mail.sent).toHaveLength(2);
    await forgot({}).expect(400);
  });

  it('mã học sinh: không gửi gì, không tra bảng học sinh, phản hồi luôn kèm hướng dẫn cho học sinh', async () => {
    const users = app.get(UsersService);
    const credentials = vi.spyOn(users, 'findCredentials');
    const byEmail = vi.spyOn(users, 'findForReset');
    const student = await forgot({ identifier: 'HSMAU01' }).expect(202);
    const unknown = await forgot({ identifier: 'MA-KHONG-CO' }).expect(202);
    expect(student.body).toEqual(unknown.body);
    expect(student.body.studentHint).toBe(true);
    expect(mail.sent).toHaveLength(0);
    expect(credentials).not.toHaveBeenCalled();
    expect(byEmail).not.toHaveBeenCalled();
  });

  it('đã liên kết Telegram: gửi thêm tin qua bot (văn bản thuần); tài khoản chờ kích hoạt thì không gửi gì', async () => {
    const telegram = app.get(TelegramBotService);
    const sendText = vi.spyOn(telegram, 'sendText').mockResolvedValue();
    const linked = await prisma.user.create({
      data: { email: `${TAG}@pvh.edu.vn`, fullName: `${TAG} <b>Tên</b>`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', telegramChatId: `${Date.now()}` },
    });
    tempUsers.push(linked.id);
    await forgot({ identifier: `${TAG}@pvh.edu.vn` }).expect(202);
    expect(mail.sent).toHaveLength(1);
    expect(mail.sent[0].html).toContain('&lt;b&gt;Tên&lt;/b&gt;');
    expect(sendText).toHaveBeenCalledTimes(1);
    const [chatId, text] = sendText.mock.calls[0];
    expect(chatId).toBe(linked.telegramChatId);
    expect(tokenOf(text)).toBe(tokenOf(mail.sent[0].text));
    expect(logged.join('\n')).not.toContain(tokenOf(text)!);

    await prisma.user.update({ where: { id: linked.id }, data: { status: 'PENDING' } });
    mail.sent.length = 0;
    sendText.mockClear();
    await limits.reset('forgot-id', `${TAG}@pvh.edu.vn`);
    await forgot({ identifier: `${TAG}@pvh.edu.vn` }).expect(202);
    expect(mail.sent).toHaveLength(0);
    expect(sendText).not.toHaveBeenCalled();
  });

  it('bước 43: email nhận thông báo đã xác minh của nhân sự cũng nhận link đặt lại và tra được; chưa xác minh hay học sinh thì không', async () => {
    const teacherRole = await prisma.role.findUniqueOrThrow({ where: { code: 'TEACHER' } });
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { code: 'STUDENT' } });
    const login = `${TAG}.gv@pvh.edu.vn`;
    const personal = `${TAG}.canhan@example.com`;
    const staff = await prisma.user.create({
      data: {
        email: login,
        fullName: `${TAG} GV`,
        passwordHash: await hashPassword(PASSWORD),
        status: 'ACTIVE',
        notifyEmail: personal,
        notifyEmailVerifiedAt: new Date(),
        roles: { create: { roleId: teacherRole.id } },
      },
    });
    const pending = `${TAG}.chuaxacminh@example.com`;
    const unverified = await prisma.user.create({
      data: { email: `${TAG}.gv2@pvh.edu.vn`, fullName: `${TAG} GV2`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', notifyEmail: pending, roles: { create: { roleId: teacherRole.id } } },
    });
    const parent = `${TAG}.phuhuynh@example.com`;
    const student = await prisma.user.create({
      data: { fullName: `${TAG} HS`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', notifyEmail: parent, notifyEmailVerifiedAt: new Date(), roles: { create: { roleId: studentRole.id } } },
    });
    tempUsers.push(staff.id, unverified.id, student.id);
    for (const id of [login, personal, pending, parent]) await limits.reset('forgot-id', id);

    // Gõ email đăng nhập: link tới cả hai hộp thư, cùng một link.
    await forgot({ identifier: login }).expect(202);
    expect(mail.sent.map((m) => m.to).sort()).toEqual([login, personal].sort());
    expect(tokenOf(mail.sent[0].text)).toBe(tokenOf(mail.sent[1].text));
    const audit = await prisma.auditLog.findFirst({ where: { action: 'auth.forgot_password', userId: staff.id }, orderBy: { id: 'desc' } });
    expect(audit?.payload).toMatchObject({ params: { via: ['email'], emails: 2 } });
    expect(JSON.stringify(audit?.payload)).not.toContain(personal);

    // Gõ email cá nhân đã xác minh: cũng tra được.
    mail.sent.length = 0;
    await forgot({ identifier: personal }).expect(202);
    expect(mail.sent.map((m) => m.to).sort()).toEqual([login, personal].sort());

    // Chưa xác minh, hoặc của học sinh: không gửi gì, phản hồi như email lạ.
    mail.sent.length = 0;
    const a = await forgot({ identifier: pending }).expect(202);
    const b = await forgot({ identifier: parent }).expect(202);
    const c = await forgot({ identifier: `${TAG}.khongco@example.com` }).expect(202);
    expect(a.body).toEqual(c.body);
    expect(b.body).toEqual(c.body);
    expect(mail.sent).toHaveLength(0);

    // Đổi mật khẩu: thư báo (không link) tới cả hai địa chỉ.
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: login, password: PASSWORD }).expect(200);
    await agent.post('/auth/change-password').send({ currentPassword: PASSWORD, newPassword: 'MatKhauMoi@43' }).expect(204);
    expect(mail.sent.map((m) => m.to).sort()).toEqual([login, personal].sort());
    expect(mail.sent[0].subject).toContain('Mật khẩu tài khoản vừa được đổi');
    expect(mail.sent[0].text).not.toMatch(/token=|https?:\/\//);
  });

  it('giới hạn 3 lần/giờ mỗi email (kể cả email không tồn tại) và 10 lần/giờ mỗi IP', async () => {
    for (let i = 0; i < 3; i++) await forgot({ identifier: 'khong-co@pvh.edu.vn' }).expect(202);
    const blocked = await forgot({ identifier: 'khong-co@pvh.edu.vn' }).expect(429);
    expect(blocked.body.message).toMatch(/quá nhiều lần/);
    await resetLimits(app, ['forgot-ip']);
    for (let i = 0; i < 10; i++) await forgot({ identifier: `ip-${i}@pvh.edu.vn` }).expect(202);
    await forgot({ identifier: 'ip-moi@pvh.edu.vn' }).expect(429);
    await resetLimits(app, ['forgot-ip']);
  });
});
