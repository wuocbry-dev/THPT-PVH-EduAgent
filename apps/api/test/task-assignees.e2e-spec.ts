// Bước 37 – giao việc cho nhiều người: giao cho cả tổ, trạng thái riêng từng người, người bị gỡ/khoá không tính vào mẫu số,
// nộp kết quả (tệp ở kho riêng tư, kiểm loại thật), chỉ người nộp và người giao xem được tệp, nhắc chỉ người chưa xong
// (tối đa 1 lần/ngày), trao đổi riêng + tin chung, tool AI chỉ trả số người nhận. Dữ liệu test mang hậu tố RUN và được dọn.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { TaskDto, TaskProgressDto, TaskThreadDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { withAudit } from './../src/features/agent/with-audit.js';
import { AuditLogService } from './../src/features/audit-log/audit-log.service.js';
import { hashPassword } from './../src/features/auth/password.js';
import { TasksAgentTools } from './../src/features/tasks/tasks.agent-tools.js';
import { UsersService } from './../src/features/users/users.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { LocalPrivateStorageService } from './../src/infrastructure/storage/local-private-storage.service.js';
import { PrivateStorageService } from './../src/infrastructure/storage/private-storage.service.js';
import { resetLimits } from './reset-limits.js';
import { newLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const EDITOR = 'bientap@pvh.edu.vn';
const RUN = String(Date.now()).slice(-7);
const TAG = `e37t-${RUN}`;
const PDF = Buffer.concat([Buffer.from('%PDF-1.4\n', 'latin1'), Buffer.alloc(2048, 0x20), Buffer.from('\n%%EOF', 'latin1')]);
const FAKE_PDF = Buffer.concat([Buffer.from('MZ\u0090\u0000', 'latin1'), Buffer.alloc(1024, 0x41)]); // .exe đổi đuôi .pdf
const inHours = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString();

type Agent = ReturnType<typeof request.agent>;

describe('Giao việc nhiều người, nộp kết quả (bước 37, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let principal: Agent;
  let editor: Agent;
  let student: Agent;
  const t: Agent[] = []; // t[0..2] trong tổ, t[3] ngoài tổ
  const tid: string[] = [];
  let departmentId: string;
  const userIds: bigint[] = [];
  const http = () => request(app.getHttpServer());

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', key: string, deptId?: bigint): Promise<string> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `${TAG}.${key}@test.pvh.edu.vn`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: `${TAG} ${key}`,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER' ? { teacherProfile: { create: { teacherCode: `E37${RUN}${key}`, departmentId: deptId ?? null } } } : {}),
      },
    });
    userIds.push(user.id);
    return email;
  }

  async function createForDepartment(name: string): Promise<TaskDto> {
    return (
      await principal
        .post('/tasks')
        .send({ title: `${TAG} ${name}`, assignees: { departmentIds: [departmentId] }, dueAt: inHours(48) })
        .expect(201)
    ).body as TaskDto;
  }

  async function uploadFile(agent: Agent, body: Buffer, mimeType: string) {
    const p = await agent.post('/private-files/presign').send({ purpose: 'TASK_SUBMISSION', filename: 'bao-cao.pdf', mimeType, size: body.length });
    if (p.status !== 201) return p;
    expect(p.body.uploadUrl).toMatch(/^\/private-files\/local-upload\/\d+\?token=/);
    await http().put(p.body.uploadUrl).set(p.body.headers).send(body).expect(204);
    return agent.post(`/private-files/${p.body.id}/complete`);
  }

  const progress = async (id: string) => (await principal.get(`/tasks/${id}/progress`).expect(200)).body as TaskProgressDto;
  const rowOf = (p: TaskProgressDto, i: number) => p.assignees.find((a) => a.userId === tid[i])!;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    await resetLimits(app, ['login']);
    const dept = await prisma.department.create({ data: { name: `Tổ ${TAG}` } });
    departmentId = dept.id.toString();
    for (let i = 0; i < 4; i++) {
      const email = await makeUser('TEACHER', `gv${i}`, i < 3 ? dept.id : undefined);
      t.push(await loginAs(email));
      tid.push((await t[i].get('/auth/me')).body.id as string);
    }
    student = await loginAs(await makeUser('STUDENT', 'hs'));
    principal = await loginAs(PRINCIPAL);
    editor = await loginAs(EDITOR);
  });

  afterAll(async () => {
    const tasks = await prisma.task.findMany({ where: { title: { startsWith: TAG } }, select: { id: true } });
    const files = await prisma.privateFile.findMany({ where: { ownerId: { in: userIds } } });
    const store = app.get(PrivateStorageService) as LocalPrivateStorageService;
    for (const f of files) await store.delete(f.key);
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { targetType: 'task', targetId: { in: tasks.map((x) => x.id) } }] } });
    await prisma.task.deleteMany({ where: { id: { in: tasks.map((x) => x.id) } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.department.deleteMany({ where: { id: BigInt(departmentId) } });
    await app.close();
  });

  it('giao cho cả tổ: chốt đúng người trong tổ đang hoạt động, giáo viên ngoài tổ không thấy', async () => {
    const groups = (await principal.get('/tasks/assignee-groups').expect(200)).body;
    expect(groups.departments.find((d: { id: string }) => d.id === departmentId)?.members).toBe(3);
    await t[0].get('/tasks/assignee-groups').expect(403);

    const task = await createForDepartment('cả tổ');
    expect(task).toMatchObject({ assigneeCount: 3, doneCount: 0, status: 'TODO', myStatus: null });
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'task.create', targetId: BigInt(task.id) } });
    expect(audit.payload).toMatchObject({ params: expect.objectContaining({ assignees: 3, departments: 1 }) });

    const mine = (await t[1].get('/tasks').expect(200)).body as TaskDto[];
    expect(mine.find((x) => x.id === task.id)).toMatchObject({ myStatus: 'TODO', assigneeCount: 3 });
    await t[3].get(`/tasks/${task.id}`).expect(403);
    expect(((await t[3].get('/tasks').expect(200)).body as TaskDto[]).some((x) => x.id === task.id)).toBe(false);
    // Người nhận mới có thông báo việc mới.
    expect(await prisma.notification.count({ where: { userId: BigInt(tid[2]), title: 'Bạn được giao việc mới' } })).toBeGreaterThan(0);
  });

  it('mỗi người đổi trạng thái riêng; người bị gỡ hoặc đã khoá không tính vào mẫu số, việc vẫn chuyển được sang DONE', async () => {
    const task = await createForDepartment('trạng thái riêng');
    const done = (await t[0].patch(`/tasks/${task.id}/status`).send({ status: 'DONE', note: 'Đã nộp tổ trưởng' }).expect(200)).body as TaskDto;
    expect(done).toMatchObject({ myStatus: 'DONE', doneCount: 1, assigneeCount: 3, status: 'IN_PROGRESS' });
    await t[1].patch(`/tasks/${task.id}/status`).send({ status: 'IN_PROGRESS' }).expect(200);
    let p = await progress(task.id);
    expect(rowOf(p, 0)).toMatchObject({ status: 'DONE', note: 'Đã nộp tổ trưởng' });
    expect(rowOf(p, 1).status).toBe('IN_PROGRESS');
    expect(rowOf(p, 2).status).toBe('TODO');
    // Biên tập viên (task:read:all) xem được tiến độ nhưng không gỡ/thêm/nhắc được.
    await editor.get(`/tasks/${task.id}/progress`).expect(200);
    await editor.delete(`/tasks/${task.id}/assignees/${tid[1]}`).expect(403);
    await t[0].get(`/tasks/${task.id}/progress`).expect(403);

    // Khoá tài khoản người thứ ba: không còn tính.
    await prisma.user.update({ where: { id: BigInt(tid[2]) }, data: { status: 'LOCKED' } });
    try {
      p = await progress(task.id);
      expect(rowOf(p, 2).locked).toBe(true);
      expect(p.task).toMatchObject({ assigneeCount: 2, doneCount: 1 });

      // Gỡ người thứ hai: có audit, họ không xem được việc nữa; còn lại một người đã xong → việc DONE.
      p = (await principal.delete(`/tasks/${task.id}/assignees/${tid[1]}`).expect(200)).body as TaskProgressDto;
      expect(rowOf(p, 1).removed).toBe(true);
      expect(p.task).toMatchObject({ assigneeCount: 1, doneCount: 1, status: 'DONE' });
      expect(await prisma.auditLog.count({ where: { action: 'task.remove_assignee', targetId: BigInt(task.id) } })).toBe(1);
      await t[1].get(`/tasks/${task.id}`).expect(403);
      await t[1].patch(`/tasks/${task.id}/status`).send({ status: 'DONE' }).expect(403);
      // Không gỡ được người cuối cùng.
      await principal.delete(`/tasks/${task.id}/assignees/${tid[0]}`).expect(400);

      // Thêm lại người đã gỡ: tính lại vào mẫu số, việc mở lại.
      p = (await principal.post(`/tasks/${task.id}/assignees`).send({ userIds: [tid[1]] }).expect(200)).body as TaskProgressDto;
      expect(p.task).toMatchObject({ assigneeCount: 2, status: 'IN_PROGRESS' });
    } finally {
      await prisma.user.update({ where: { id: BigInt(tid[2]) }, data: { status: 'ACTIVE' } });
    }
  });

  it('nộp kết quả: kiểm loại tệp thật, chỉ người nộp và người giao tải được tệp', async () => {
    const task = await createForDepartment('nộp tệp');
    // Khai báo loại không nhận / nội dung giả mạo → bị từ chối, object bị xoá.
    expect((await t[0].post('/private-files/presign').send({ purpose: 'TASK_SUBMISSION', filename: 'a.html', mimeType: 'text/html', size: 10 })).status).toBe(400);
    const fake = await uploadFile(t[0], FAKE_PDF, 'application/pdf');
    expect(fake.status).toBe(400);
    // Học sinh không tải tệp cho việc được.
    await student.post('/private-files/presign').send({ purpose: 'TASK_SUBMISSION', filename: 'a.pdf', mimeType: 'application/pdf', size: 10 }).expect(403);

    const file = (await uploadFile(t[0], PDF, 'application/pdf')).body as { id: string; filename: string };
    expect(file.filename).toBe('bao-cao.pdf');
    // Người nhận khác không dùng được tệp của t0.
    await t[1].post(`/tasks/${task.id}/submissions`).send({ fileIds: [file.id] }).expect(400);
    // Người ngoài việc không nộp được.
    await t[3].post(`/tasks/${task.id}/submissions`).send({ content: 'Nộp hộ' }).expect(403);

    const sub = await t[0].post(`/tasks/${task.id}/submissions`).send({ content: 'Báo cáo tháng', fileIds: [file.id], markDone: true }).expect(201);
    expect(sub.body.files).toHaveLength(1);
    expect(((await t[0].get(`/tasks/${task.id}`).expect(200)).body as TaskDto).myStatus).toBe('DONE');
    // Tệp đã dùng thì không gắn được vào lần nộp khác.
    await t[0].post(`/tasks/${task.id}/submissions`).send({ fileIds: [file.id] }).expect(400);
    // Người giao được báo có bài nộp.
    const principalId = BigInt((await principal.get('/auth/me')).body.id);
    expect(await prisma.notification.count({ where: { userId: principalId, title: 'Có kết quả nộp cho công việc', body: { contains: TAG } } })).toBeGreaterThan(0);

    // Người nộp và người giao: URL ký sẵn tải đúng tệp, luôn là tải về.
    for (const agent of [t[0], principal]) {
      const access = (await agent.post(`/tasks/${task.id}/files/${file.id}/access`).expect(200)).body as { url: string };
      expect(access.url).toMatch(/^\/private-files\/files\/\d+\?token=/);
      const got = await http().get(access.url).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      }).expect(200);
      expect(got.headers['content-disposition']).toMatch(/^attachment/);
      expect(Buffer.compare(got.body as Buffer, PDF)).toBe(0);
    }
    // Người nhận khác của cùng việc, người ngoài việc, biên tập viên: 404; học sinh: 403.
    for (const agent of [t[1], t[3], editor]) await agent.post(`/tasks/${task.id}/files/${file.id}/access`).expect(404);
    await student.post(`/tasks/${task.id}/files/${file.id}/access`).expect(403);
    // Token sai không đọc được.
    await http().get(`/private-files/files/${file.id}?token=sai`).expect(403);

    // Người giao thấy bài nộp trong luồng của t0; t1 không thấy luồng của t0.
    const thread = (await principal.get(`/tasks/${task.id}/thread`).query({ userId: tid[0] }).expect(200)).body as TaskThreadDto;
    expect(thread.submissions).toHaveLength(1);
    await t[1].get(`/tasks/${task.id}/thread`).query({ userId: tid[0] }).expect(403);
    expect(((await t[1].get(`/tasks/${task.id}/thread`).expect(200)).body as TaskThreadDto).submissions).toHaveLength(0);
  });

  it('nhắc chỉ người chưa xong, tối đa một lần mỗi ngày', async () => {
    const task = await createForDepartment('nhắc');
    await t[0].patch(`/tasks/${task.id}/status`).send({ status: 'DONE' }).expect(200);
    await t[0].post(`/tasks/${task.id}/remind`).expect(403);
    const res = await principal.post(`/tasks/${task.id}/remind`).expect(200);
    expect(res.body.reminded).toBe(2);
    const reminded = await prisma.notification.findMany({
      where: { title: 'Nhắc việc chưa xong', body: { contains: `${TAG} nhắc` } },
      select: { userId: true, channel: true },
    });
    expect(reminded.map((n) => n.userId.toString()).sort()).toEqual([tid[1], tid[2]].sort());
    expect(reminded.every((n) => n.channel === 'web')).toBe(true); // chưa liên kết Telegram
    await principal.post(`/tasks/${task.id}/remind`).expect(429);
    expect((await progress(task.id)).lastRemindedAt).not.toBeNull();
  });

  it('trao đổi: luồng riêng từng người, tin chung chỉ người giao viết', async () => {
    const task = await createForDepartment('trao đổi');
    const c0 = (await t[0].post(`/tasks/${task.id}/comments`).send({ body: 'Em xin thêm 1 ngày' }).expect(201)).body;
    expect(c0.broadcast).toBe(false); // người nhận không gửi tin chung được: tin luôn vào luồng của mình
    await t[0].post(`/tasks/${task.id}/comments`).send({ body: 'Viết vào luồng người khác', userId: tid[1] }).expect(403);
    await principal.post(`/tasks/${task.id}/comments`).send({ body: 'Đồng ý', userId: tid[0] }).expect(201);
    await principal.post(`/tasks/${task.id}/comments`).send({ body: 'Nhắc chung: nộp bản mềm' }).expect(201);

    const own = (await t[0].get(`/tasks/${task.id}/thread`).expect(200)).body as TaskThreadDto;
    expect(own.comments.map((c) => c.body)).toEqual(['Em xin thêm 1 ngày', 'Đồng ý']);
    expect(own.broadcasts.map((c) => c.body)).toEqual(['Nhắc chung: nộp bản mềm']);
    expect(own).toMatchObject({ canBroadcast: false, canSubmit: true });
    const other = (await t[1].get(`/tasks/${task.id}/thread`).expect(200)).body as TaskThreadDto;
    expect(other.comments).toHaveLength(0);
    expect(other.broadcasts).toHaveLength(1);
    await t[3].get(`/tasks/${task.id}/thread`).expect(403);
    // Audit không ghi nội dung tin.
    const logs = await prisma.auditLog.findMany({ where: { action: 'task.comment', targetId: BigInt(task.id) } });
    expect(logs).toHaveLength(3);
    expect(JSON.stringify(logs.map((l) => l.payload))).not.toContain('Đồng ý');
  });

  it('API cũ vẫn chạy: giao một người, đổi người phụ trách; việc nhiều người không đổi bằng assigneeId', async () => {
    const single = (await principal.post('/tasks').send({ title: `${TAG} một người`, assigneeId: tid[0], dueAt: inHours(10) }).expect(201)).body as TaskDto;
    expect(single).toMatchObject({ assigneeId: tid[0], assigneeCount: 1 });
    const moved = (await principal.patch(`/tasks/${single.id}`).send({ assigneeId: tid[3] }).expect(200)).body as TaskDto;
    expect(moved).toMatchObject({ assigneeId: tid[3], assigneeCount: 1 });
    await t[0].get(`/tasks/${single.id}`).expect(403);
    await t[3].get(`/tasks/${single.id}`).expect(200);

    const many = await createForDepartment('nhiều người');
    await principal.patch(`/tasks/${many.id}`).send({ assigneeId: tid[3] }).expect(400);
    await principal.post('/tasks').send({ title: `${TAG} rỗng`, dueAt: inHours(10) }).expect(400);
  });

  it('tool AI create_task giao cho tổ, kết quả chỉ có số người nhận', async () => {
    const user = await app.get(UsersService).findAuthUserByEmail(PRINCIPAL);
    if (!user) throw new Error('Không có tài khoản BGH');
    const ctx = { user, channel: 'telegram' as const };
    const tool = app
      .get(TasksAgentTools)
      .buildTools(ctx)
      .map((x) => withAudit(x, ctx, app.get(AuditLogService)))
      .find((x) => x.name === 'create_task')!;
    const result = await tool.handler({ title: `${TAG} từ AI`, departmentIds: [departmentId], dueAt: inHours(24) }, {});
    const text = (result.content[0] as { text: string }).text;
    expect(JSON.parse(text)).toMatchObject({ assigneeCount: 3 });
    expect(text).not.toContain(`${TAG} gv`); // không lộ tên người nhận
    expect(text).not.toContain('assigneeName');
  });
});
