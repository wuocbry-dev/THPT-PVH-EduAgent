// Bước 43 – thông báo qua email: xác minh địa chỉ, nhắc sự kiện (đổi giờ, không gửi trùng), thông báo quan trọng (Telegram +
// email, giới hạn của giáo viên, hẹn giờ/huỷ), huỷ nhận một chạm, tạm ngừng sau 3 lỗi vĩnh viễn, công tắc tắt. MailService
// driver memory (không gọi SMTP thật); Telegram bị chặn trong e2e. Cấu hình email giả lập bằng spy (không sửa CSDL test).
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { InboxDto, NotifyEmailDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AnnouncementsService } from './../src/features/announcements/announcements.service.js';
import { hashPassword } from './../src/features/auth/password.js';
import { EmailSenderService } from './../src/features/email-notify/email-sender.service.js';
import { EventRemindersService } from './../src/features/email-notify/event-reminders.service.js';
import { SettingsService } from './../src/features/settings/settings.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { MailService } from './../src/infrastructure/mail/mail.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { resetLimits } from './reset-limits.js';
import { newLogin } from '../src/features/users/user-emails.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const RUN = String(Date.now()).slice(-7);
const tag = (s: string) => `${s}${RUN}`;
const HOUR = 3600_000;

type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string; notify: string };

describe('Thông báo qua email (bước 43, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let mail: MailService;
  let sender: EmailSenderService;
  let reminders: EventRemindersService;
  let limits: RateLimitService;
  let principal: Agent;
  let principalId: string;
  let yearId: bigint;
  let subjectId: bigint;
  let clsA: bigint;
  let clsB: bigint;
  let teacher: Person; // dạy lớp A, đã liên kết Telegram
  let sa: Person; // lớp A, sẽ xác minh email
  let sa2: Person; // lớp A, email chưa xác minh
  let sb: Person; // lớp B, email đã xác minh (dùng cho lỗi vĩnh viễn)
  let teacherAgent: Agent;
  let saAgent: Agent;
  let firstAuditId = 0n;
  const userIds: bigint[] = [];
  const settings: Record<string, string> = {
    'mail.notify_enabled': 'true',
    'notify.quiet_start': '00:00',
    'notify.quiet_end': '00:00',
    'notify.teacher_important_per_week': '1',
    'notify.event_default_offsets': '1440',
  };

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string, classId?: bigint, extra: Record<string, unknown> = {}): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e43.${code.toLowerCase()}@pvh.edu.vn`;
    const notify = `nhan.${code.toLowerCase()}@example.com`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(role === 'TEACHER' ? email : null),
        fullName: `${role === 'TEACHER' ? 'GV' : 'HS'} ${code}`,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER'
          ? { teacherProfile: { create: { teacherCode: code } } }
          : { studentProfile: { create: { studentCode: code, enrollments: { create: { classId: classId! } } } } }),
        ...extra,
      },
    });
    userIds.push(user.id);
    return { id: user.id.toString(), email: role === 'TEACHER' ? email : code, notify };
  }

  const rows = (where: Record<string, unknown>) => prisma.emailDelivery.findMany({ where, orderBy: { id: 'asc' } });
  const announce = (agent: Agent, body: Record<string, unknown>) =>
    agent.post('/announcements').send({ title: tag(`TB ${Math.random().toString(36).slice(2, 6)} `), content: '<p>Nội dung thông báo</p>', ...body });
  const tokenIn = (text: string, page: string) => new RegExp(`${page}\\?token=([\\w-]+)`).exec(text)?.[1] ?? null;
  const sentTo = (address: string) => mail.sent.filter((m) => m.to === address);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    mail = app.get(MailService);
    sender = app.get(EmailSenderService);
    reminders = app.get(EventRemindersService);
    limits = app.get(RateLimitService);
    expect(mail.driver).toBe('memory');
    firstAuditId = (await prisma.auditLog.findFirst({ orderBy: { id: 'desc' }, select: { id: true } }))?.id ?? 0n;

    const s = app.get(SettingsService);
    const original = s.effective.bind(s);
    vi.spyOn(s, 'effective').mockImplementation(async (key) => settings[key] ?? original(key));

    yearId = (await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true } })).id;
    const gradeId = (await prisma.grade.findFirstOrThrow({ where: { level: 11 } })).id;
    subjectId = (await prisma.subject.create({ data: { code: tag('EM'), name: `Môn EM ${RUN}` } })).id;
    clsA = (await prisma.schoolClass.create({ data: { section: tag('EA'), gradeId, schoolYearId: yearId } })).id;
    clsB = (await prisma.schoolClass.create({ data: { section: tag('EB'), gradeId, schoolYearId: yearId } })).id;
    teacher = await makeUser('TEACHER', tag('E43T'), undefined, { telegramChatId: `9${RUN}`, emails: { create: { purpose: 'LOGIN', address: `e43.${tag('E43T').toLowerCase()}@pvh.edu.vn`, verifiedAt: new Date() } } });
    sa = await makeUser('STUDENT', tag('E43A'), clsA);
    sa2 = await makeUser('STUDENT', tag('E43C'), clsA);
    sb = await makeUser('STUDENT', tag('E43B'), clsB);
    await prisma.userEmail.create({ data: { userId: BigInt(sb.id), purpose: 'NOTIFY', address: sb.notify, verifiedAt: new Date() } });
    await prisma.teachingAssignment.create({ data: { classId: clsA, subjectId, teacherId: BigInt(teacher.id), periodsPerWeek: 2 } });

    principal = await loginAs(PRINCIPAL);
    principalId = (await principal.get('/auth/me').expect(200)).body.id;
    teacherAgent = await loginAs(teacher.email);
    saAgent = await loginAs(sa.email);
    for (const id of [principalId, teacher.id]) {
      await limits.reset('announcement-send', id);
      await limits.reset('important-mark', id);
    }
    for (const p of [sa, sa2]) await limits.reset('email-verify-link', p.id);
    await resetLimits(app, ['email-verify-ip', 'email-unsubscribe-ip']);
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    const anns = await prisma.announcement.findMany({ where: { title: { endsWith: RUN } }, select: { id: true } });
    const events = await prisma.event.findMany({ where: { title: { endsWith: RUN } }, select: { id: true } });
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          { targetType: 'announcement', targetId: { in: anns.map((a) => a.id) } },
          { targetType: 'event', targetId: { in: events.map((e) => e.id) } },
        ],
      },
    });
    await prisma.emailDelivery.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { refType: 'announcement', refId: { in: anns.map((a) => a.id) } }, { refType: 'event', refId: { in: events.map((e) => e.id) } }] } });
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { refType: 'announcement', refId: { in: anns.map((a) => a.id) } }] } });
    await withHistoryPurge(prisma, (tx) => tx.announcement.deleteMany({ where: { id: { in: anns.map((a) => a.id) } } }));
    await prisma.event.deleteMany({ where: { id: { in: events.map((e) => e.id) } } });
    await prisma.teachingAssignment.deleteMany({ where: { classId: { in: [clsA, clsB] } } });
    await prisma.classEnrollment.deleteMany({ where: { classId: { in: [clsA, clsB] } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.schoolClass.deleteMany({ where: { id: { in: [clsA, clsB] } } });
    await prisma.subject.deleteMany({ where: { id: subjectId } });
    await app.close();
  });

  it('học sinh thêm email → link xác minh một lần; chưa xác minh thì trạng thái "đang chờ"', async () => {
    mail.sent.length = 0;
    // Thêm/đổi/xoá email phải nhập lại mật khẩu hiện tại.
    await saAgent.put('/me/notify-email').send({ email: sa.notify }).expect(400);
    await saAgent.put('/me/notify-email').send({ email: sa.notify, password: 'sai-mat-khau' }).expect(400);
    expect(sentTo(sa.notify)).toHaveLength(0);
    const pending = (await saAgent.put('/me/notify-email').send({ email: sa.notify, password: PASSWORD }).expect(200)).body as NotifyEmailDto;
    expect(pending.state).toBe('pending');
    const msg = sentTo(sa.notify).at(-1)!;
    expect(msg.subject).toContain('Xác minh');
    const token = tokenIn(msg.text, '/xac-minh-email')!;
    expect(token).toBeTruthy();
    // Token mờ: không chứa id hay địa chỉ.
    expect(token).not.toContain(sa.id);
    expect(Buffer.from(token, 'base64url').toString('latin1')).not.toContain('example.com');

    await request(app.getHttpServer()).post('/public/email/verify').send({ token }).expect(200);
    await request(app.getHttpServer()).post('/public/email/verify').send({ token }).expect(400);
    const verified = (await saAgent.get('/me/notify-email').expect(200)).body as NotifyEmailDto;
    expect(verified.state).toBe('verified');
    // Học sinh: vừa xác minh thì chưa nhận link quên mật khẩu (chờ 72 giờ).
    expect(verified.resetUsable).toBe(false);
    expect(Date.parse(verified.resetReadyAt!)).toBeGreaterThan(Date.now() + 71 * HOUR);

    // Học sinh thứ hai chỉ thêm, không xác minh.
    const a2 = await loginAs(sa2.email);
    expect(((await a2.put('/me/notify-email').send({ email: sa2.notify, password: PASSWORD }).expect(200)).body as NotifyEmailDto).state).toBe('pending');
    // Học sinh không có email đăng nhập do trường cấp: không có gì để xác minh.
    await saAgent.post('/me/login-email/verify').expect(400);
  });

  describe('nhắc sự kiện', () => {
    let eventId: string;
    let teachersEventId: string;
    const base = Date.now();
    const start = new Date(base + 25 * HOUR);

    it('nhắc đúng đối tượng: học sinh lớp mình; sự kiện chỉ nhân sự không bao giờ tới học sinh; chưa xác minh không có thư', async () => {
      eventId = (
        await principal
          .post('/events')
          .send({ title: tag('Họp lớp '), startAt: start.toISOString(), endAt: new Date(base + 26 * HOUR).toISOString(), audience: 'CLASS', classId: clsA.toString(), remindOffsets: [1440] })
          .expect(201)
      ).body.id;
      teachersEventId = (
        await principal
          .post('/events')
          .send({ title: tag('Họp tổ '), startAt: start.toISOString(), endAt: new Date(base + 26 * HOUR).toISOString(), audience: 'TEACHERS' })
          .expect(201)
      ).body.id;
      mail.sent.length = 0;
      const fake = new Date(base + HOUR + 2 * 60_000);
      await reminders.scan(fake);

      const forEvent = await rows({ refType: 'event', refId: BigInt(eventId) });
      expect(forEvent.map((r) => r.userId.toString())).toEqual([sa.id]);
      // Giáo viên đã liên kết Telegram + tin thường → không email (vẫn có tin Telegram).
      expect(await prisma.notification.count({ where: { userId: BigInt(teacher.id), refType: 'event', refId: BigInt(eventId) } })).toBe(1);
      expect(await rows({ refType: 'event', refId: BigInt(teachersEventId), userId: { in: [BigInt(sa.id), BigInt(sa2.id), BigInt(sb.id)] } })).toHaveLength(0);
      expect(await prisma.notification.count({ where: { refType: 'event', refId: BigInt(teachersEventId), userId: { in: [BigInt(sa.id), BigInt(sb.id)] } } })).toBe(0);

      await sender.runOnce(fake);
      const msg = sentTo(sa.notify);
      expect(msg).toHaveLength(1);
      expect(msg[0].subject).toContain('Họp lớp');
      expect(msg[0].headers?.['List-Unsubscribe']).toMatch(/\/api\/public\/email\/unsubscribe\?token=/);
      expect(msg[0].html).toContain('Xem trên cổng');

      // Quét lại không tạo thư mới.
      await reminders.scan(fake);
      expect(await rows({ refType: 'event', refId: BigInt(eventId) })).toHaveLength(1);
    });

    it('đổi giờ sau khi đã nhắc: một thư "Sự kiện đổi giờ" rồi nhắc theo giờ mới, không trùng', async () => {
      const newStart = new Date(start.getTime() + 2 * HOUR);
      mail.sent.length = 0;
      await principal.patch(`/events/${eventId}`).send({ startAt: newStart.toISOString(), endAt: new Date(newStart.getTime() + HOUR).toISOString() }).expect(200);
      await principal.patch(`/events/${eventId}`).send({ location: 'Phòng 12' }).expect(200);
      await reminders.scan(new Date(base + HOUR + 15 * 60_000));
      const after = await rows({ refType: 'event', refId: BigInt(eventId), userId: BigInt(sa.id) });
      expect(after.map((r) => r.title)).toEqual([expect.stringContaining('Nhắc sự kiện'), expect.stringContaining('Sự kiện đổi giờ')]);

      const due = new Date(newStart.getTime() - 24 * HOUR + 60_000);
      await reminders.scan(due);
      await reminders.scan(due);
      const final = await rows({ refType: 'event', refId: BigInt(eventId), userId: BigInt(sa.id) });
      expect(final).toHaveLength(3);
      await sender.runOnce(due);
      // Thư đổi giờ và nhắc theo giờ mới: mỗi dòng đi đúng một lần (cùng một lượt thì gộp thành một thư).
      expect(sentTo(sa.notify).length).toBeGreaterThanOrEqual(1);
      expect(sentTo(sa.notify).length).toBeLessThanOrEqual(2);
      expect((await rows({ refType: 'event', refId: BigInt(eventId), userId: BigInt(sa.id) })).every((r) => r.status === 'SENT')).toBe(true);
    });

    it('huỷ nhận một loại tin: mở link (GET) không đổi gì; POST tắt đúng loại đó, loại khác vẫn gửi', async () => {
      const msg = mail.sent.find((m) => m.to === sa.notify)!;
      const token = tokenIn(msg.html, '/huy-nhan-email')!;
      expect(token).toBeTruthy();
      const get = await request(app.getHttpServer()).get(`/public/email/unsubscribe?token=${token}`);
      expect([401, 404]).toContain(get.status);
      expect(await prisma.notificationPreference.count({ where: { userId: BigInt(sa.id) } })).toBe(0);

      const res = await request(app.getHttpServer()).post(`/public/email/unsubscribe?token=${token}`).send('List-Unsubscribe=One-Click').expect(200);
      expect(res.body.category).toBe('event_reminder');
      const prefs = (await saAgent.get('/me/notification-preferences').expect(200)).body as { categories: { category: string; emailEnabled: boolean }[] };
      expect(prefs.categories.find((c) => c.category === 'event_reminder')?.emailEnabled).toBe(false);
      expect(prefs.categories.find((c) => c.category === 'important_announcement')?.emailEnabled).toBe(true);
      // Học sinh không thấy loại tin của nhân sự.
      expect(prefs.categories.map((c) => c.category)).not.toContain('contact_new');
      expect(prefs.categories.map((c) => c.category)).not.toContain('system_alert');

      const id2 = (
        await principal
          .post('/events')
          .send({ title: tag('Văn nghệ '), startAt: new Date(base + 30 * HOUR).toISOString(), endAt: new Date(base + 31 * HOUR).toISOString(), audience: 'CLASS', classId: clsA.toString(), remindOffsets: [1440] })
          .expect(201)
      ).body.id;
      await reminders.scan(new Date(base + 6 * HOUR + 2 * 60_000));
      expect(await rows({ refType: 'event', refId: BigInt(id2), userId: BigInt(sa.id) })).toHaveLength(0);

      const ann = (await announce(principal, { audience: 'CLASS', classId: clsA.toString(), important: true }).expect(201)).body;
      expect(await rows({ refType: 'announcement', refId: BigInt(ann.id), userId: BigInt(sa.id) })).toHaveLength(1);
    });
  });

  describe('thông báo quan trọng', () => {
    it('giáo viên đã liên kết Telegram: tin thường không email; quan trọng có Telegram + email; hộp thông báo không hiện bản sao', async () => {
      const normal = (await announce(principal, { audience: 'CLASS', classId: clsA.toString() }).expect(201)).body;
      expect(await rows({ refType: 'announcement', refId: BigInt(normal.id) })).toHaveLength(0);

      const imp = (await announce(principal, { audience: 'CLASS', classId: clsA.toString(), important: true }).expect(201)).body;
      expect(imp.important).toBe(true);
      const emails = await rows({ refType: 'announcement', refId: BigInt(imp.id) });
      expect(emails.map((r) => r.userId.toString()).sort()).toEqual([sa.id, teacher.id].sort());
      expect(emails.every((r) => r.important && r.expiresAt && r.expiresAt.getTime() - Date.now() > 70 * HOUR)).toBe(true);
      // Telegram: một tin cho người đã liên kết (giáo viên), không cho học sinh chưa liên kết.
      const tg = await prisma.notification.findMany({ where: { refType: 'announcement', refId: BigInt(imp.id) } });
      expect(tg.map((n) => [n.userId.toString(), n.channel])).toEqual([[teacher.id, 'telegram']]);
      const inbox = (await teacherAgent.get('/announcements/inbox').expect(200)).body as InboxDto;
      expect(inbox.items.filter((i) => i.title === imp.title)).toHaveLength(1);
      expect(inbox.items.find((i) => i.title === imp.title)?.important).toBe(true);
      // Học sinh chưa xác minh email: không có thư.
      expect(emails.some((r) => r.userId.toString() === sa2.id)).toBe(false);
    });

    it('giáo viên: chỉ lớp mình (403), hết lượt trong tuần thì 429; xem trước cho biết số lượt và số người nhận email', async () => {
      const preview = (await teacherAgent.post('/announcements/important-preview').send({ audience: 'CLASS', classId: clsA.toString() }).expect(200)).body;
      expect(preview).toMatchObject({ unlimited: false, limit: 1, remaining: 1, recipients: 2, emailRecipients: 1 });
      await announce(teacherAgent, { audience: 'CLASS', classId: clsB.toString(), important: true }).expect(403);
      await teacherAgent.post('/announcements/important-preview').send({ audience: 'CLASS', classId: clsB.toString() }).expect(403);
      // 403 không trừ lượt.
      await announce(teacherAgent, { audience: 'CLASS', classId: clsA.toString(), important: true }).expect(201);
      const blocked = await announce(teacherAgent, { audience: 'CLASS', classId: clsA.toString(), important: true }).expect(429);
      expect(blocked.body.message).toMatch(/quan trọng/);
      await announce(teacherAgent, { audience: 'CLASS', classId: clsA.toString() }).expect(201);
      // BGH không giới hạn.
      expect((await principal.post('/announcements/important-preview').send({ audience: 'SCHOOL' }).expect(200)).body.unlimited).toBe(true);
    });

    it('hẹn giờ: chỉ gửi email khi tới giờ; đã huỷ hẹn thì không gửi', async () => {
      const publishAt = new Date(Date.now() + HOUR).toISOString();
      const later = (await announce(principal, { audience: 'CLASS', classId: clsA.toString(), important: true, publishAt }).expect(201)).body;
      const cancelled = (await announce(principal, { audience: 'CLASS', classId: clsA.toString(), important: true, publishAt }).expect(201)).body;
      expect(await rows({ refType: 'announcement', refId: { in: [BigInt(later.id), BigInt(cancelled.id)] } })).toHaveLength(0);
      await principal.post(`/announcements/${cancelled.id}/cancel`).expect(200);
      await app.get(AnnouncementsService).activateDue(new Date(Date.now() + 2 * HOUR));
      expect((await rows({ refType: 'announcement', refId: BigInt(later.id) })).map((r) => r.userId.toString()).sort()).toEqual([sa.id, teacher.id].sort());
      expect(await rows({ refType: 'announcement', refId: BigInt(cancelled.id) })).toHaveLength(0);
    });

    it('3 lỗi vĩnh viễn (SMTP 5xx) → tạm ngừng gửi tới địa chỉ đó và báo trên web', async () => {
      const send = mail.send.bind(mail);
      const spy = vi.spyOn(mail, 'send').mockImplementation(async (m) => {
        if (m.to === sb.notify) throw Object.assign(new Error('550 Mailbox unavailable'), { responseCode: 550 });
        return send(m);
      });
      for (let i = 0; i < 3; i++) await announce(principal, { audience: 'CLASS', classId: clsB.toString(), important: true }).expect(201);
      await sender.runOnce();
      spy.mockRestore();
      const u = await prisma.userEmail.findUniqueOrThrow({ where: { userId_purpose: { userId: BigInt(sb.id), purpose: 'NOTIFY' } } });
      expect(u.pausedAt).not.toBeNull();
      expect(u.failCount).toBe(3);
      const note = await prisma.notification.findFirst({ where: { userId: BigInt(sb.id), title: 'Email nhận thông báo đang tạm ngừng' } });
      expect(note?.channel).toBe('web');
      expect(note?.body).not.toContain(sb.notify);
      // Đang tạm ngừng: thư mới không được tạo.
      const next = (await announce(principal, { audience: 'CLASS', classId: clsB.toString(), important: true }).expect(201)).body;
      expect(await rows({ refType: 'announcement', refId: BigInt(next.id) })).toHaveLength(0);
    });

    it('tắt công tắc email: không tạo thư nào (thông báo vẫn gửi bình thường)', async () => {
      settings['mail.notify_enabled'] = 'false';
      try {
        const ann = (await announce(principal, { audience: 'CLASS', classId: clsA.toString(), important: true }).expect(201)).body;
        expect(await rows({ refType: 'announcement', refId: BigInt(ann.id) })).toHaveLength(0);
      } finally {
        settings['mail.notify_enabled'] = 'true';
      }
    });
  });

  it('không thư nào chứa URL ký sẵn hay mã nhạy cảm; nhật ký không có địa chỉ email', async () => {
    await sender.runOnce();
    for (const m of mail.sent) {
      expect(`${m.text}\n${m.html}`).not.toMatch(/X-Amz-|Signature=|\/diem\b|\b[A-Z0-9]{5}-[A-Z0-9]{5}\b/);
    }
    const audits = await prisma.auditLog.findMany({ where: { id: { gt: firstAuditId } }, select: { action: true, payload: true } });
    const dump = JSON.stringify(audits);
    for (const p of [sa, sa2, sb, teacher]) expect(dump).not.toContain(p.notify);
    expect(audits.some((a) => a.action === 'email.verified')).toBe(true);
  });
});
