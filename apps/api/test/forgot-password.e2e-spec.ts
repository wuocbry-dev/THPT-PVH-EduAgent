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
import { hasLogin, newLogin } from '../src/features/users/user-emails.js';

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
    await prisma.userToken.deleteMany({ where: { userId: { in: tempUsers } } });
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
    const user = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin(TEACHER) } });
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
      data: { emails: newLogin(`${TAG}@pvh.edu.vn`), fullName: `${TAG} <b>Tên</b>`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', telegramChatId: `${Date.now()}` },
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
        emails: { create: [{ purpose: 'LOGIN', address: login }, { purpose: 'NOTIFY', address: personal, verifiedAt: new Date() }] },
        fullName: `${TAG} GV`,
        passwordHash: await hashPassword(PASSWORD),
        status: 'ACTIVE',
        roles: { create: { roleId: teacherRole.id } },
      },
    });
    const pending = `${TAG}.chuaxacminh@example.com`;
    const unverified = await prisma.user.create({
      data: { emails: { create: [{ purpose: 'LOGIN', address: `${TAG}.gv2@pvh.edu.vn` }, { purpose: 'NOTIFY', address: pending }] }, fullName: `${TAG} GV2`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', roles: { create: { roleId: teacherRole.id } } },
    });
    const parent = `${TAG}.phuhuynh@example.com`;
    const student = await prisma.user.create({
      data: { emails: { create: [{ purpose: 'NOTIFY', address: parent, verifiedAt: new Date() }] }, fullName: `${TAG} HS`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', roles: { create: { roleId: studentRole.id } } },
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

    // Chưa xác minh, hoặc của học sinh vừa xác minh (chưa qua 72 giờ): không gửi gì, phản hồi như email lạ.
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

  it('bước 43: nhân sự bật đăng nhập bằng email cá nhân đã xác minh (nhập lại mật khẩu), tài khoản cấp vẫn dùng được; quản trị bật/tắt hộ', async () => {
    const teacherRole = await prisma.role.findUniqueOrThrow({ where: { code: 'TEACHER' } });
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { code: 'STUDENT' } });
    const login = `${TAG}.dn@pvh.edu.vn`;
    const personal = `${TAG}.dncanhan@example.com`;
    const owner = await prisma.user.create({
      data: { emails: { create: [{ purpose: 'LOGIN', address: login }, { purpose: 'NOTIFY', address: personal, verifiedAt: new Date() }] }, fullName: `${TAG} Chủ`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', roles: { create: { roleId: teacherRole.id } } },
    });
    // Tài khoản khác đang dùng một địa chỉ làm email đăng nhập; người thứ ba xác minh đúng địa chỉ đó làm email cá nhân.
    const other = `${TAG}.khac@example.com`;
    const holder = await prisma.user.create({ data: { emails: newLogin(other), fullName: `${TAG} Khác`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', roles: { create: { roleId: teacherRole.id } } } });
    const clash = await prisma.user.create({
      data: { emails: { create: [{ purpose: 'LOGIN', address: `${TAG}.trung@pvh.edu.vn` }, { purpose: 'NOTIFY', address: other, verifiedAt: new Date() }] }, fullName: `${TAG} Trùng`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', roles: { create: { roleId: teacherRole.id } } },
    });
    const student = await prisma.user.create({
      data: { fullName: `${TAG} HS2`, passwordHash: await hashPassword(PASSWORD), status: 'ACTIVE', studentProfile: { create: { studentCode: `${TAG}HS`.toUpperCase().slice(0, 20) } }, roles: { create: { roleId: studentRole.id } } },
    });
    tempUsers.push(owner.id, holder.id, clash.id, student.id);
    await resetLimits(app, ['login']);
    const signIn = (identifier: string) => request(app.getHttpServer()).post('/auth/login').send({ identifier, password: PASSWORD });

    await signIn(personal).expect(401);
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: login, password: PASSWORD }).expect(200);
    await agent.put('/me/notify-email/login').send({ enabled: true, password: 'sai-mat-khau' }).expect(400);
    mail.sent.length = 0;
    const on = await agent.put('/me/notify-email/login').send({ enabled: true, password: PASSWORD }).expect(200);
    expect(on.body.notifyLogin).toBe(true);
    expect(mail.sent.map((m) => m.to).sort()).toEqual([login, personal].sort());
    expect(mail.sent[0].text).not.toContain(personal);

    // Đăng nhập được bằng cả email cá nhân lẫn tài khoản cấp sẵn, cùng một người.
    expect((await signIn(personal).expect(200)).body.id).toBe(owner.id.toString());
    expect((await signIn(login).expect(200)).body.id).toBe(owner.id.toString());
    const audit = await prisma.auditLog.findFirst({ where: { action: 'email.login_enable', targetId: owner.id }, orderBy: { id: 'desc' } });
    expect(JSON.stringify(audit?.payload)).not.toContain(personal);

    // Trùng email đăng nhập của tài khoản khác → 409; học sinh → 403.
    const clashAgent = request.agent(app.getHttpServer());
    await clashAgent.post('/auth/login').send({ identifier: `${TAG}.trung@pvh.edu.vn`, password: PASSWORD }).expect(200);
    await clashAgent.put('/me/notify-email/login').send({ enabled: true, password: PASSWORD }).expect(409);
    const studentAgent = request.agent(app.getHttpServer());
    await studentAgent.post('/auth/login').send({ identifier: `${TAG}HS`.toUpperCase().slice(0, 20), password: PASSWORD }).expect(200);
    await studentAgent.put('/me/notify-email/login').send({ enabled: true, password: PASSWORD }).expect(403);

    // Quản trị tắt hộ → email cá nhân không đăng nhập được nữa; bật lại hộ được; học sinh → 400.
    const admin = request.agent(app.getHttpServer());
    await admin.post('/auth/login').send({ identifier: 'admin@pvh.edu.vn', password: PASSWORD }).expect(200);
    await admin.put(`/users/${owner.id}/notify-email-login`).send({ enabled: false }).expect(200);
    await signIn(personal).expect(401);
    const list = (await admin.get(`/users?q=${encodeURIComponent(login)}`).expect(200)).body as { items: { id: string; personalEmail: string | null; personalEmailLogin: boolean }[] };
    const row = list.items.find((u) => u.id === owner.id.toString())!;
    expect(row.personalEmail).toMatch(/\*\*\*@example\.com$/);
    expect(row.personalEmailLogin).toBe(false);
    await admin.put(`/users/${owner.id}/notify-email-login`).send({ enabled: true }).expect(200);
    await signIn(personal).expect(200);
    await admin.put(`/users/${student.id}/notify-email-login`).send({ enabled: true }).expect(400);

    // Đổi email cá nhân → thôi dùng để đăng nhập cho tới khi xác minh và bật lại.
    await agent.post('/auth/login').send({ identifier: login, password: PASSWORD }).expect(200);
    const changed = await agent.put('/me/notify-email').send({ email: `${TAG}.moi@example.com`, password: PASSWORD }).expect(200);
    expect(changed.body.notifyLogin).toBe(false);
    await signIn(personal).expect(401);
    await resetLimits(app, ['login']);
  });

  it('học sinh: email nhận thông báo đã xác minh dùng được cho quên mật khẩu sau 72 giờ; đổi/xoá email và đổi mật khẩu đều được báo', async () => {
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { code: 'STUDENT' } });
    const code = `${TAG}HSE`.toUpperCase().slice(-20);
    const personal = `${TAG}.hsemail@example.com`;
    const next = `${TAG}.hsmoi@example.com`;
    const school = `${TAG}.hs@truong.edu.vn`;
    const NEW_PASSWORD = 'MatKhauHs@43';
    const st = await prisma.user.create({
      data: { emails: { create: [{ purpose: 'NOTIFY', address: personal, verifiedAt: new Date() }] },
        fullName: `${TAG} HS email`,
        passwordHash: await hashPassword(PASSWORD),
        status: 'ACTIVE',
        studentProfile: { create: { studentCode: code } },
        roles: { create: { roleId: studentRole.id } },
      },
    });
    tempUsers.push(st.id);
    for (const id of [personal, school]) await limits.reset('forgot-id', id);

    // Vừa xác minh: chưa nhận link (phản hồi như mọi email khác).
    await forgot({ identifier: personal }).expect(202);
    expect(mail.sent).toHaveLength(0);

    // Qua 72 giờ: link tới đúng email đó, đặt lại được.
    await prisma.userEmail.updateMany({ where: { userId: st.id, purpose: 'NOTIFY' }, data: { verifiedAt: new Date(Date.now() - 73 * 3600_000) } });
    await limits.reset('forgot-id', personal);
    await forgot({ identifier: personal }).expect(202);
    expect(mail.sent.map((m) => m.to)).toEqual([personal]);
    const token = tokenOf(mail.sent[0].text)!;
    mail.sent.length = 0;
    await request(app.getHttpServer()).post('/auth/reset-password').send({ token, newPassword: NEW_PASSWORD }).expect(204);

    // Đổi mật khẩu: thư báo (lời khuyên cho học sinh) + thông báo trên cổng.
    expect(mail.sent.map((m) => m.to)).toEqual([personal]);
    expect(mail.sent[0].text).toContain('giáo viên chủ nhiệm');
    expect(mail.sent[0].text).not.toMatch(/token=/);
    const pwdNote = await prisma.notification.findFirst({ where: { userId: st.id, title: 'Mật khẩu vừa được đổi' } });
    expect(pwdNote?.channel).toBe('web');

    // Đổi email (nhập lại mật khẩu): địa chỉ cũ nhận thư báo không link, địa chỉ mới nhận link xác minh.
    await resetLimits(app, ['login']);
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: code, password: NEW_PASSWORD }).expect(200);
    mail.sent.length = 0;
    await agent.put('/me/notify-email').send({ email: next, password: 'sai-mat-khau' }).expect(400);
    await agent.put('/me/notify-email').send({ email: next, password: NEW_PASSWORD }).expect(200);
    const toOld = mail.sent.filter((m) => m.to === personal);
    expect(toOld).toHaveLength(1);
    expect(toOld[0].subject).toContain('vừa được đổi');
    expect(toOld[0].text).not.toContain(next);
    expect(toOld[0].text).not.toMatch(/token=/);
    expect(mail.sent.some((m) => m.to === next && m.subject.includes('Xác minh'))).toBe(true);
    // Địa chỉ cũ thôi nhận link quên mật khẩu.
    mail.sent.length = 0;
    await limits.reset('forgot-id', personal);
    await forgot({ identifier: personal }).expect(202);
    expect(mail.sent).toHaveLength(0);

    // Xoá email: phải nhập lại mật khẩu; địa chỉ chưa xác minh không nhận thư; luôn có thông báo trên cổng.
    await agent.delete('/me/notify-email').send({}).expect(400);
    await agent.delete('/me/notify-email').send({ password: NEW_PASSWORD }).expect(200);
    expect(mail.sent).toHaveLength(0);
    expect(await prisma.notification.count({ where: { userId: st.id, channel: 'web', title: { startsWith: 'Email nhận thông báo vừa' } } })).toBe(2);

    // Học sinh được trường cấp email đăng nhập: nhận link quên mật khẩu ngay, xác minh được để nhận thông báo.
    await prisma.user.update({ where: { id: st.id }, data: { emails: newLogin(school) } });
    await forgot({ identifier: school }).expect(202);
    expect(mail.sent.map((m) => m.to)).toEqual([school]);
    mail.sent.length = 0;
    await agent.post('/me/login-email/verify').expect(200);
    expect(mail.sent.map((m) => m.to)).toEqual([school]);
    expect(mail.sent[0].subject).toContain('Xác minh');
    await resetLimits(app, ['login']);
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
