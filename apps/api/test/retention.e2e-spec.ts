// Bước 37 – lưu giữ dữ liệu: job dọn dữ liệu quá hạn theo retention.*, dữ liệu trong hạn và bảng điểm không bị đụng; xuất
// nhật ký CSV (setting:manage + nhập lại mật khẩu, tối đa 1 năm, chống chèn công thức); dung lượng các bảng lớn nhất.
// Dữ liệu test mang tiền tố TAG và được dọn.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { TableSizeDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { RetentionService } from './../src/features/retention/retention.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { resetLimits } from './reset-limits.js';
import { hasLogin, newLogin } from '../src/features/users/user-emails.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const ADMIN = 'admin@pvh.edu.vn';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const TAG = `e37r-${Date.now()}`;
const DAY = 24 * 60 * 60 * 1000;
const ago = (days: number) => new Date(Date.now() - days * DAY);

describe('Lưu giữ dữ liệu, xuất nhật ký (bước 37, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let studentId: bigint;
  let adminId: bigint;
  const ids: Record<string, bigint> = {};

  async function loginAs(identifier: string) {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    await resetLimits(app, ['login']);
    adminId = (await prisma.user.findFirstOrThrow({ where: { emails: hasLogin(ADMIN) } })).id;
    const role = await prisma.role.findUniqueOrThrow({ where: { code: 'STUDENT' } });
    studentId = (
      await prisma.user.create({
        data: { emails: newLogin(`${TAG}.hs@test.pvh.edu.vn`), fullName: `${TAG} HS`, passwordHash: await hashPassword(PASSWORD), roles: { create: { roleId: role.id } }, studentProfile: { create: { studentCode: TAG.slice(-20) } } },
      })
    ).id;
  });

  afterAll(async () => {
    await prisma.auditLog.deleteMany({ where: { OR: [{ action: { contains: TAG } }, { targetType: { contains: TAG } }] } });
    await prisma.notification.deleteMany({ where: { userId: studentId } });
    await withHistoryPurge(prisma, (tx) => tx.announcement.deleteMany({ where: { title: { startsWith: TAG } } }));
    await prisma.quiz.deleteMany({ where: { title: { startsWith: TAG } } });
    await prisma.libraryItem.deleteMany({ where: { title: { startsWith: TAG } } });
    await prisma.libraryCategory.deleteMany({ where: { name: { startsWith: TAG } } });
    await prisma.agentAction.deleteMany({ where: { toolName: { startsWith: TAG } } });
    await prisma.user.deleteMany({ where: { id: studentId } });
    await app.close();
  });

  it('dữ liệu quá hạn bị xoá, dữ liệu trong hạn và bảng điểm không bị đụng', async () => {
    // Nhật ký: thường cũ (xoá), thường mới (giữ), về điểm 800 ngày (giữ, mốc 1825), về điểm 2000 ngày (xoá).
    const audit = (action: string, createdAt: Date) =>
      prisma.auditLog.create({ data: { channel: 'web', action: `${action}${TAG}`, createdAt }, select: { id: true } });
    ids.auditOld = (await audit('post.x_', ago(800))).id;
    ids.auditNew = (await audit('post.x_', ago(10))).id;
    ids.auditScore = (await audit('score.x_', ago(800))).id;
    ids.auditScoreOld = (await audit('score.x_', ago(2000))).id;

    // Thông báo hệ thống: đã đọc cũ (xoá), chưa đọc cũ (giữ), đã đọc gần đây (giữ).
    const note = (readAt: Date | null, createdAt: Date) =>
      prisma.notification.create({ data: { userId: studentId, channel: 'web', title: TAG, body: 'x', readAt, createdAt }, select: { id: true } });
    ids.noteOld = (await note(ago(400), ago(410))).id;
    ids.noteUnread = (await note(null, ago(410))).id;
    ids.noteRecent = (await note(ago(5), ago(6))).id;

    // Dấu đã đọc: thông báo hết hạn 200 ngày (xoá), thông báo còn hạn (giữ).
    const ann = (expiresAt: Date | null) =>
      prisma.announcement.create({
        data: { title: `${TAG} tb`, content: '<p>x</p>', audience: 'SCHOOL', createdBy: adminId, publishAt: new Date('2020-01-01T00:00:00Z'), expiresAt, reads: { create: { userId: studentId } } },
        select: { id: true },
      });
    ids.annExpired = (await ann(ago(200))).id;
    ids.annLive = (await ann(null)).id;

    // Lượt đọc thư viện theo ngày: cũ (xoá), gần đây (giữ); tổng lượt đọc của tài liệu giữ nguyên.
    const category = await prisma.libraryCategory.create({ data: { name: `${TAG} dm`, slug: `${TAG}-dm` } });
    const item = await prisma.libraryItem.create({
      data: {
        title: `${TAG} tl`,
        slug: `${TAG}-tl`,
        kind: 'PDF',
        categoryId: category.id,
        source: 'SELF_AUTHORED',
        license: 'Nội bộ',
        submittedBy: adminId,
        views: { create: [{ day: ago(410), count: 1 }, { day: ago(400), count: 3 }, { day: ago(3), count: 5 }] },
      },
    });

    // Lượt làm trắc nghiệm cũ: bài đã ẩn (xoá), bài đang mở (giữ).
    const subject = await prisma.subject.findFirstOrThrow();
    const quiz = (status: 'ARCHIVED' | 'PUBLISHED') =>
      prisma.quiz.create({
        data: {
          title: `${TAG} q ${status}`,
          subject: { connect: { id: subject.id } },
          grade: { connect: { level: 10 } },
          audience: 'ALL',
          status,
          creator: { connect: { id: adminId } },
          attempts: { create: { studentId, startedAt: ago(800) } },
        },
        include: { attempts: true },
      });
    ids.attemptArchived = (await quiz('ARCHIVED')).attempts[0].id;
    ids.attemptOpen = (await quiz('PUBLISHED')).attempts[0].id;

    // Yêu cầu xác nhận của AI: xong và cũ (xoá), đang chờ dù cũ (giữ).
    const action = (status: 'DONE' | 'PENDING') =>
      prisma.agentAction.create({
        data: { userId: adminId, toolName: `${TAG}_${status}`, args: {}, status, expiresAt: ago(199), createdAt: ago(200) },
        select: { id: true },
      });
    ids.actionDone = (await action('DONE')).id;
    ids.actionPending = (await action('PENDING')).id;

    const before = {
      scores: await prisma.score.count(),
      history: await prisma.scoreHistory.count(),
      terms: await prisma.termResult.count(),
      enrollments: await prisma.classEnrollment.count(),
      transfers: await prisma.classTransfer.count(),
    };
    const result = await app.get(RetentionService).run();
    expect(result.failed).toEqual([]); // mọi câu lệnh dọn chạy được trên lược đồ hiện tại
    expect(result.total).toBeGreaterThanOrEqual(7);

    const exists = {
      auditOld: await prisma.auditLog.count({ where: { id: ids.auditOld } }),
      auditNew: await prisma.auditLog.count({ where: { id: ids.auditNew } }),
      auditScore: await prisma.auditLog.count({ where: { id: ids.auditScore } }),
      auditScoreOld: await prisma.auditLog.count({ where: { id: ids.auditScoreOld } }),
      noteOld: await prisma.notification.count({ where: { id: ids.noteOld } }),
      noteUnread: await prisma.notification.count({ where: { id: ids.noteUnread } }),
      noteRecent: await prisma.notification.count({ where: { id: ids.noteRecent } }),
      readExpired: await prisma.announcementRead.count({ where: { announcementId: ids.annExpired } }),
      readLive: await prisma.announcementRead.count({ where: { announcementId: ids.annLive } }),
      viewsLeft: await prisma.libraryViewDaily.count({ where: { itemId: item.id } }),
      attemptArchived: await prisma.quizAttempt.count({ where: { id: ids.attemptArchived } }),
      attemptOpen: await prisma.quizAttempt.count({ where: { id: ids.attemptOpen } }),
      actionDone: await prisma.agentAction.count({ where: { id: ids.actionDone } }),
      actionPending: await prisma.agentAction.count({ where: { id: ids.actionPending } }),
    };
    expect(exists).toEqual({
      auditOld: 0,
      auditNew: 1,
      auditScore: 1,
      auditScoreOld: 0,
      noteOld: 0,
      noteUnread: 1,
      noteRecent: 1,
      readExpired: 0,
      readLive: 1,
      viewsLeft: 2,
      attemptArchived: 0,
      attemptOpen: 1,
      actionDone: 0,
      actionPending: 1,
    });
    // Các ngày cũ dồn vào một dòng, tổng lượt đọc của tài liệu không đổi.
    expect((await prisma.libraryViewDaily.aggregate({ where: { itemId: item.id }, _sum: { count: true } }))._sum.count).toBe(9);
    // Bảng điểm, tổng kết, xếp lớp, chuyển lớp không đổi.
    expect({
      scores: await prisma.score.count(),
      history: await prisma.scoreHistory.count(),
      terms: await prisma.termResult.count(),
      enrollments: await prisma.classEnrollment.count(),
      transfers: await prisma.classTransfer.count(),
    }).toEqual(before);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'retention.purge' }, orderBy: { id: 'desc' } });
    expect(log.payload).toMatchObject({ params: expect.objectContaining({ audit_logs: expect.any(Number), total: result.total }) });
  });

  it('xuất nhật ký CSV: cần setting:manage và mật khẩu, tối đa 1 năm, ô bắt đầu bằng = bị vô hiệu hoá', async () => {
    await prisma.auditLog.create({ data: { channel: 'web', action: `post.csv_${TAG}`, targetType: `=HYPERLINK("x")${TAG}`.slice(0, 50), targetId: 1n } });
    const admin = await loginAs(ADMIN);
    const principal = await loginAs(PRINCIPAL);
    const from = new Date(Date.now() - 2 * 3_600_000).toISOString();
    const to = new Date(Date.now() + 60_000).toISOString();
    await principal.post('/audit-logs/export').send({ from, to, password: PASSWORD }).expect(403);
    await admin.post('/audit-logs/export').send({ from, to, password: 'sai-mat-khau' }).expect(400);
    await admin.post('/audit-logs/export').send({ from: ago(400).toISOString(), to, password: PASSWORD }).expect(400);

    const res = await admin.post('/audit-logs/export').send({ from, to, password: PASSWORD }).expect(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(/^attachment/);
    expect(res.text).toContain(`post.csv_${TAG}`);
    expect(res.text).toContain(`"'=HYPERLINK(""x"")`);
    expect(res.text).not.toMatch(/(^|,)=HYPERLINK/m);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'audit.export', userId: adminId }, orderBy: { id: 'desc' } });
    expect(log.payload).toMatchObject({ params: expect.objectContaining({ from, rows: expect.any(Number) }) });
    await prisma.auditLog.deleteMany({ where: { id: log.id } });
  });

  it('trang giám sát xem dung lượng các bảng lớn nhất (system:read)', async () => {
    const admin = await loginAs(ADMIN);
    const tables = (await admin.get('/monitoring/tables').expect(200)).body as TableSizeDto[];
    expect(tables.length).toBeGreaterThan(3);
    const [largest] = await prisma.$queryRaw<{ name: string }[]>`SELECT relname AS name FROM pg_stat_user_tables ORDER BY pg_total_relation_size(relid) DESC, relname LIMIT 1`;
    expect(tables.map((t) => t.table)).toContain(largest.name);
    expect(tables[0].bytes).toBeGreaterThanOrEqual(tables[tables.length - 1].bytes);
    const teacher = await loginAs('gv.toan@pvh.edu.vn');
    await teacher.get('/monitoring/tables').expect(403);
  });
});
