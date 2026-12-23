// Bước 36 (U1) – quản trị đặt mật khẩu hộ: mọi phiên cũ bị thu hồi; đăng nhập lại thì chỉ /auth/me và /auth/change-password dùng
// được, API khác trả 403 kèm mã PASSWORD_CHANGE_REQUIRED; đổi mật khẩu xong thì dùng bình thường. Cần PostgreSQL và Redis.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { PASSWORD_CHANGE_REQUIRED } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { resetLimits } from './reset-limits.js';
import { newLogin } from '../src/features/users/user-emails.js';

const ADMIN = 'admin@pvh.edu.vn';
const PASSWORD = 'Pvh@2026';
const RUN = String(Date.now()).slice(-6);
const EMAIL = `e36p.${RUN}@pvh.edu.vn`;
const startedAt = new Date();

type Agent = ReturnType<typeof request.agent>;

describe('Buộc đổi mật khẩu sau khi quản trị đặt hộ (bước 36, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let userId: bigint;

  async function loginAs(identifier: string, password = PASSWORD): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password }).expect(200);
    return agent;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    await resetLimits(app, ['login']);
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'TEACHER' } });
    userId = (
      await prisma.user.create({
        data: { emails: newLogin(EMAIL), fullName: `GV đặt hộ ${RUN}`, passwordHash: await hashPassword(PASSWORD), roles: { create: { roleId: role.id } } },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.userToken.deleteMany({ where: { userId } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId }, { action: 'user.reset_password', targetId: userId, createdAt: { gte: startedAt } }] } });
    await prisma.user.delete({ where: { id: userId } });
    await app.close();
  });

  it('đặt hộ → thu hồi phiên; đăng nhập lại chỉ xem phiên và đổi mật khẩu; đổi xong dùng bình thường', async () => {
    const before = await loginAs(EMAIL);
    await before.get('/tasks').expect(200);

    const admin = await loginAs(ADMIN);
    await admin.post(`/users/${userId}/reset-password`).send({ newPassword: 'Tam@12345' }).expect(204);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).mustChangePassword).toBe(true);
    // Mọi phiên đang có bị thu hồi: refresh token cũ không dùng được nữa.
    await before.post('/auth/refresh').expect(401);

    const after = await loginAs(EMAIL, 'Tam@12345');
    const me = await after.get('/auth/me').expect(200);
    expect(me.body.mustChangePassword).toBe(true);
    const blocked = await after.get('/tasks').expect(403);
    expect(blocked.body).toMatchObject({ code: PASSWORD_CHANGE_REQUIRED, message: 'Bạn cần đổi mật khẩu trước khi tiếp tục' });
    await after.get('/announcements/inbox').expect(403);

    // 403 thông thường (thiếu quyền) không có mã này.
    const normal = await (await loginAs(ADMIN)).get('/teaching/summary').expect(403);
    expect(normal.body.code).toBeUndefined();

    await after.post('/auth/change-password').send({ currentPassword: 'Tam@12345', newPassword: 'Moi@12345' }).expect(204);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: userId } })).mustChangePassword).toBe(false);
    await after.get('/tasks').expect(200);
    expect((await after.get('/auth/me').expect(200)).body.mustChangePassword).toBe(false);
  });
});
