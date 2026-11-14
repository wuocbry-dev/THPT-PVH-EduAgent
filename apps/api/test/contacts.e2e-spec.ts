// F07 + bước 37 – liên hệ: gửi form (token có ký, ô ẩn, gửi quá nhanh, giới hạn theo IP/email, lọc thư rác), xem/đổi
// trạng thái, trả lời qua email (driver memory) hoặc ghi chú cuộc gọi. Dữ liệu test mang tiền tố TAG và được dọn.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { CONTACTS_PER_HOUR, type ContactDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { ContactsService } from './../src/features/contacts/contacts.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { MailService } from './../src/infrastructure/mail/mail.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { resetLimits } from './reset-limits.js';

const PASSWORD = 'Pvh@2026';
const EDITOR = 'bientap@pvh.edu.vn';
const TEACHER = 'gv.toan@pvh.edu.vn';
const TAG = `e37c-${Date.now()}`;
const OK = /xin cảm ơn/;

describe('Liên hệ: chống spam và trả lời (F07, bước 37, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let contacts: ContactsService;
  let mail: MailService;
  const http = () => request(app.getHttpServer());

  const valid = (name: string, over: Record<string, unknown> = {}) => ({
    fullName: 'Nguyễn Văn A',
    email: `${TAG}.${name.replace(/\s+/g, '-')}@example.com`.normalize('NFD').replace(/[^\x20-\x7e]/g, ''),
    phone: '0901234567',
    subject: `${TAG} ${name}`,
    message: 'Tôi muốn hỏi về thủ tục nhập học lớp 10.',
    ...over,
  });
  const token = async () => (await http().get('/contacts/form-token').expect(200)).body.token as string;
  // Lấy token xong rồi mới tạo request gửi (hai request supertest không được chạy xen nhau trên cùng một server).
  const send = async (body: Record<string, unknown>, status = 201) => {
    const formToken = await token();
    return http().post('/contacts').send({ formToken, ...body }).expect(status);
  };
  const saved = (name: string) => prisma.contact.findFirst({ where: { subject: `${TAG} ${name}` } });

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
    contacts = app.get(ContactsService);
    mail = app.get(MailService);
    await resetLimits(app, ['contact', 'login']);
    // Thời gian điền form tối thiểu: tắt cho các test thường, bật lại ở test "gửi quá nhanh".
    contacts.minFillMs = 0;
  });

  afterAll(async () => {
    const rows = await prisma.contact.findMany({ where: { subject: { startsWith: TAG } }, select: { id: true } });
    await prisma.auditLog.deleteMany({ where: { targetType: 'contact', targetId: { in: rows.map((r) => r.id) } } });
    await prisma.notification.deleteMany({ where: { title: 'Có liên hệ mới', body: { contains: TAG } } });
    await prisma.contact.deleteMany({ where: { id: { in: rows.map((r) => r.id) } } });
    await resetLimits(app, ['contact']);
    await app.close();
  });

  it('gửi form hợp lệ → lưu NEW (nội dung được làm sạch), báo người xử lý', async () => {
    const res = await send(valid('hợp lệ', { message: 'Xin chào <script>alert(1)</script><b>nhà trường</b> ạ' }), 201);
    expect(res.body.message).toMatch(OK);
    const row = await saved('hợp lệ');
    expect(row).toMatchObject({ status: 'NEW' });
    expect(row!.message).not.toMatch(/<|alert/);
    expect(await prisma.notification.count({ where: { title: 'Có liên hệ mới', body: { contains: `${TAG} hợp lệ` } } })).toBeGreaterThan(0);
  });

  it('dữ liệu sai bị từ chối (400)', async () => {
    await send(valid('thiếu', { fullName: '' }), 400);
    await send(valid('email sai', { email: 'khong-phai-email' }), 400);
    await send(valid('ngắn', { message: 'ngắn' }), 400);
    const noContact = await send(valid('không liên lạc', { email: '', phone: '' }), 400);
    expect(JSON.stringify(noContact.body)).toMatch(/email hoặc số điện thoại/);
  });

  it('ô ẩn, thiếu token, token giả, gửi quá nhanh: phản hồi như thành công nhưng không lưu', async () => {
    expect((await send(valid('bot ô ẩn', { website: 'http://spam.example' }), 201)).body.message).toMatch(OK);
    expect((await http().post('/contacts').send(valid('bot không token')).expect(201)).body.message).toMatch(OK);
    expect((await http().post('/contacts').send({ ...valid('bot token giả'), formToken: '1700000000000.abc.xyz' }).expect(201)).body.message).toMatch(OK);
    contacts.minFillMs = 3000;
    try {
      expect((await send(valid('bot nhanh'))).body.message).toMatch(OK);
    } finally {
      contacts.minFillMs = 0;
    }
    for (const name of ['bot ô ẩn', 'bot không token', 'bot token giả', 'bot nhanh']) expect(await saved(name)).toBeNull();
  });

  it('nội dung quá nhiều liên kết → lưu SPAM, không báo người xử lý, không hiện trong danh sách mặc định', async () => {
    await send(valid('rác', { message: 'Mua ngay http://a.x http://b.x https://c.x www.d.x giá rẻ' }), 201);
    const row = await saved('rác');
    expect(row!.status).toBe('SPAM');
    expect(await prisma.notification.count({ where: { title: 'Có liên hệ mới', body: { contains: `${TAG} rác` } } })).toBe(0);
    const editor = await loginAs(EDITOR);
    const normal = (await editor.get('/contacts').query({ pageSize: 100 }).expect(200)).body.items as ContactDto[];
    expect(normal.some((c) => c.id === row!.id.toString())).toBe(false);
    const spam = (await editor.get('/contacts').query({ status: 'SPAM', pageSize: 100 }).expect(200)).body.items as ContactDto[];
    expect(spam.some((c) => c.id === row!.id.toString())).toBe(true);
  });

  it(`giới hạn ${CONTACTS_PER_HOUR} lần/giờ theo IP và theo email`, async () => {
    const limits = app.get(RateLimitService);
    await resetLimits(app, ['contact']);
    const sameEmail = valid('cùng email').email;
    for (let i = 1; i <= CONTACTS_PER_HOUR; i++) await send(valid(`email ${i}`, { email: sameEmail }), 201);
    // Đổi IP vẫn bị chặn theo email: giả lập bằng cách xoá bộ đếm IP.
    await resetLimits(app, ['contact']);
    expect((await send(valid('email quá', { email: sameEmail }), 429)).body.message).toMatch(/quá nhiều liên hệ/);
    await limits.reset('contact-email', sameEmail);

    await resetLimits(app, ['contact']);
    for (let i = 1; i <= CONTACTS_PER_HOUR; i++) await send(valid(`ip ${i}`), 201);
    await send(valid('ip quá'), 429);
    expect(await saved('ip quá')).toBeNull();
    await resetLimits(app, ['contact']);
  });

  it('trả lời qua email: đúng người nhận, lưu bản trả lời, trạng thái REPLIED, audit không ghi nội dung', async () => {
    await send(valid('trả lời'), 201);
    const row = (await saved('trả lời'))!;
    const teacher = await loginAs(TEACHER);
    await teacher.post(`/contacts/${row.id}/replies`).send({ channel: 'EMAIL', body: 'x' }).expect(403);
    await http().post(`/contacts/${row.id}/replies`).send({ channel: 'EMAIL', body: 'x' }).expect(401);

    const editor = await loginAs(EDITOR);
    const before = mail.sent.length;
    const res = await editor.post(`/contacts/${row.id}/replies`).send({ channel: 'EMAIL', body: 'Nhà trường mời quý vị tới phòng tuyển sinh.' }).expect(201);
    const dto = res.body as ContactDto;
    expect(dto.status).toBe('REPLIED');
    expect(dto.replies).toHaveLength(1);
    expect(dto.replies[0]).toMatchObject({ channel: 'EMAIL', sentOk: true });
    const sent = mail.sent.slice(before);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(row.email);
    expect(sent[0].text).toContain('phòng tuyển sinh');
    expect(sent[0].subject).toContain('Trả lời');
    const logs = await prisma.auditLog.findMany({ where: { action: 'contact.reply', targetId: row.id } });
    expect(logs).toHaveLength(1);
    expect(JSON.stringify(logs[0].payload)).not.toMatch(/tuyển sinh|example\.com/);
  });

  it('người gửi không có email: không trả lời qua email được, ghi chú cuộc gọi; đổi trạng thái có audit', async () => {
    await send(valid('chỉ số điện thoại', { email: null }), 201);
    const row = (await saved('chỉ số điện thoại'))!;
    const editor = await loginAs(EDITOR);
    const noEmail = await editor.post(`/contacts/${row.id}/replies`).send({ channel: 'EMAIL', body: 'Thư' }).expect(400);
    expect(noEmail.body.message).toContain('0901234567');
    const note = await editor.post(`/contacts/${row.id}/replies`).send({ channel: 'PHONE', body: 'Đã gọi, phụ huynh hẹn chiều mai lên trường.' }).expect(201);
    expect(note.body).toMatchObject({ status: 'REPLIED' });
    expect(note.body.replies[0]).toMatchObject({ channel: 'PHONE', sentOk: null });

    const closed = await editor.patch(`/contacts/${row.id}/status`).send({ status: 'CLOSED' }).expect(200);
    expect(closed.body.status).toBe('CLOSED');
    expect(await prisma.auditLog.count({ where: { action: 'contact.update_status', targetId: row.id } })).toBe(1);
    await editor.patch(`/contacts/${row.id}/status`).send({ status: 'READ' }).expect(400);
    await editor.patch('/contacts/999999999/status').send({ status: 'CLOSED' }).expect(404);
  });
});
