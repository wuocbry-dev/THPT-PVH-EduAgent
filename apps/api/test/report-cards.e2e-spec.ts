// Bước 53 – phiếu liên lạc theo đợt: BGH tạo đợt, GVCN nhập/gửi/gửi lại/nhắc, học sinh (cha mẹ) xem và xác nhận theo phiên bản.
// Dữ liệu tạo mang hậu tố RUN và được dọn khi xong (phiếu và xác nhận xoá bằng cờ thpt.allow_history_purge).
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { AssessmentDto, MyReportCardDto, MyReportCardsDto, ReportClassDto, ReportPeriodDto, ReportProgressDto, ReportSendResultDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { newLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const ADMIN = 'admin@pvh.edu.vn';
const RUN = String(Date.now()).slice(-6);
const startedAt = new Date();
const COMMENT = `Em ngoan, chăm chỉ ${RUN}`;
const PARENT_NOTE = `Cảm ơn cô ${RUN}`;

type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string; name: string };

describe('Phiếu liên lạc (bước 53, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let limits: RateLimitService;
  let principal: Agent;
  let homeroom: Agent;
  let teacher: Agent; // giáo viên bộ môn, không chủ nhiệm
  let yearId: bigint;
  let sem1: { id: string; start: string; end: string };
  let classId: string;
  let math: string;
  let lit: string;
  let tH: Person;
  let tL: Person;
  let s1: Person;
  let s2: Person;
  let tx: AssessmentDto;
  let mid: ReportPeriodDto;
  let term: ReportPeriodDto;
  let oldYear: bigint | null = null;
  const userIds: bigint[] = [];
  const periodIds: bigint[] = [];

  async function loginAs(email: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: email, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e53r.${code.toLowerCase()}@pvh.edu.vn`;
    const name = `${role === 'TEACHER' ? 'GV' : 'HS'} ${code}`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: name,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER' ? { teacherProfile: { create: { teacherCode: code } } } : { studentProfile: { create: { studentCode: code } } }),
      },
    });
    userIds.push(user.id);
    return { id: user.id.toString(), email, name };
  }

  const classPath = (periodId: string) => `/report-periods/${periodId}/classes/${classId}`;
  const resetLimits = async () => {
    for (const id of userIds) for (const name of ['score-read', 'score-write', 'report-send', 'report-ack']) await limits.reset(name, id.toString());
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    limits = app.get(RateLimitService);
    principal = await loginAs(PRINCIPAL);
    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    yearId = year.id;
    const s = year.semesters[0]!;
    sem1 = { id: s.id.toString(), start: s.startDate.toISOString().slice(0, 10), end: s.endDate.toISOString().slice(0, 10) };
    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: 10 } });
    math = (await prisma.subject.create({ data: { code: `RM${RUN}`, name: `Toán phiếu ${RUN}` } })).id.toString();
    lit = (await prisma.subject.create({ data: { code: `RV${RUN}`, name: `Văn phiếu ${RUN}` } })).id.toString();
    tH = await makeUser('TEACHER', `RH${RUN}`);
    tL = await makeUser('TEACHER', `RL${RUN}`);
    s1 = await makeUser('STUDENT', `RS1${RUN}`);
    s2 = await makeUser('STUDENT', `RS2${RUN}`);
    classId = (await prisma.schoolClass.create({ data: { section: `R${RUN}`, gradeId: grade.id, schoolYearId: yearId, homeroomTeacherId: BigInt(tH.id) } })).id.toString();
    for (const st of [s1, s2]) await prisma.classEnrollment.create({ data: { studentId: BigInt(st.id), classId: BigInt(classId) } });
    await prisma.teachingAssignment.createMany({
      data: [
        { classId: BigInt(classId), subjectId: BigInt(math), teacherId: BigInt(tH.id), periodsPerWeek: 2 },
        { classId: BigInt(classId), subjectId: BigInt(lit), teacherId: BigInt(tL.id), periodsPerWeek: 3 },
      ],
    });
    await resetLimits();
    homeroom = await loginAs(tH.email);
    teacher = await loginAs(tL.email);
    // Toán: một đợt thường xuyên đã công bố (7,5 và 8). Văn: một đợt giữa kỳ còn nháp trong khoảng đợt (chỉ được nêu tên môn).
    tx = (await homeroom.post('/scores/assessments').send({ type: 'THUONG_XUYEN', semesterId: sem1.id, subjectId: math, classId, testDate: sem1.start }).expect(201)).body;
    await homeroom
      .put(`/scores/assessments/${tx.id}/classes/${classId}`)
      .send({ entries: [{ studentId: s1.id, value: '7,5' }, { studentId: s2.id, value: '8' }] })
      .expect(200);
    await homeroom.post(`/scores/assessments/${tx.id}/classes/${classId}/publish`).expect(200);
    const gk = await prisma.assessment.create({
      data: { code: `GK-E53-${RUN}`, type: 'GIUA_KY', semesterId: BigInt(sem1.id), subjectId: BigInt(lit), gradeId: (await prisma.grade.findUniqueOrThrow({ where: { level: 10 } })).id, testDate: new Date(`${sem1.start}T00:00:00Z`), createdBy: BigInt(tH.id) },
    });
    await prisma.assessmentClass.create({ data: { assessmentId: gk.id, classId: BigInt(classId) } });
  });

  afterAll(async () => {
    const ids = await prisma.reportPeriod.findMany({ where: { OR: [{ id: { in: periodIds } }, { name: { endsWith: RUN } }] }, select: { id: true } });
    const all = ids.map((p) => p.id);
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.reportAck.deleteMany({ where: { cardVersion: { card: { periodId: { in: all } } } } }),
      prisma.reportCardRegularScore.deleteMany({ where: { subject: { cardVersion: { card: { periodId: { in: all } } } } } }),
      prisma.reportCardSubject.deleteMany({ where: { cardVersion: { card: { periodId: { in: all } } } } }),
      prisma.reportCardVersion.deleteMany({ where: { card: { periodId: { in: all } } } }),
      prisma.reportCard.deleteMany({ where: { periodId: { in: all } } }),
    ]);
    await prisma.reportPeriod.deleteMany({ where: { id: { in: all } } });
    const aIds = (await prisma.assessment.findMany({ where: { subjectId: { in: [BigInt(math), BigInt(lit)] } }, select: { id: true } })).map((a) => a.id);
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.scoreHistory.deleteMany({ where: { assessmentId: { in: aIds } } }),
    ]);
    await prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.assessment.deleteMany({ where: { id: { in: aIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { action: { startsWith: 'report_' }, createdAt: { gte: startedAt } }] } });
    await prisma.teachingAssignment.deleteMany({ where: { subjectId: { in: [BigInt(math), BigInt(lit)] } } });
    await prisma.classEnrollment.deleteMany({ where: { studentId: { in: userIds } } });
    await prisma.schoolClass.deleteMany({ where: { section: { endsWith: RUN } } });
    if (oldYear) await prisma.schoolYear.deleteMany({ where: { id: oldYear } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.subject.deleteMany({ where: { id: { in: [BigInt(math), BigInt(lit)] } } });
    await app.close();
  });

  it('BGH tạo đợt: khoảng ngày ngoài học kỳ → 400; đợt cuối kỳ phải kết thúc cuối học kỳ, mỗi học kỳ một đợt; giáo viên không tạo được', async () => {
    const body = { semesterId: sem1.id, name: `Đợt 1 ${RUN}`, kind: 'MID', fromDate: sem1.start, toDate: sem1.end };
    await principal.post('/report-periods').send({ ...body, fromDate: '2001-01-01' }).expect(400);
    await homeroom.post('/report-periods').send(body).expect(403);
    mid = (await principal.post('/report-periods').send(body).expect(201)).body;
    periodIds.push(BigInt(mid.id));
    await principal.post('/report-periods').send(body).expect(409); // trùng tên trong học kỳ
    const termBody = { ...body, name: `Cuối kỳ ${RUN}`, kind: 'TERM' };
    await principal.post('/report-periods').send({ ...termBody, toDate: sem1.start }).expect(400);
    term = (await principal.post('/report-periods').send(termBody).expect(201)).body;
    periodIds.push(BigInt(term.id));
    await principal.post('/report-periods').send({ ...termBody, name: `Cuối kỳ 2 ${RUN}` }).expect(409);
    // GVCN thấy danh sách đợt; giáo viên bộ môn không chủ nhiệm thì không.
    const list = (await homeroom.get('/report-periods').expect(200)).body as { periods: ReportPeriodDto[]; homeroomClasses: { id: string }[] };
    expect(list.periods.map((p) => p.id)).toEqual(expect.arrayContaining([mid.id, term.id]));
    expect(list.homeroomClasses.map((c) => c.id)).toContain(classId);
    await teacher.get('/report-periods').expect(403);
  });

  it('GVCN nhập, xem; môn còn đợt giữa kỳ nháp chỉ hiện tên; giáo viên bộ môn và BGH không ghi được', async () => {
    const entries = [
      { studentId: s1.id, absencesExcused: 1, absencesUnexcused: 0, conductLevel: 'TOT', comment: `<b>${COMMENT}</b>` },
      { studentId: s2.id, absencesExcused: 0, absencesUnexcused: 2, conductLevel: 'KHA', comment: null },
    ];
    await teacher.put(`${classPath(mid.id)}/entries`).send({ entries }).expect(403);
    await principal.put(`${classPath(mid.id)}/entries`).send({ entries }).expect(403);
    const view = (await homeroom.put(`${classPath(mid.id)}/entries`).send({ entries }).expect(200)).body as ReportClassDto;
    expect(view).toMatchObject({ view: 'HOMEROOM', canEdit: true, canSend: true, blockedReason: null });
    expect(view.unpublishedSubjects).toEqual([`Văn phiếu ${RUN}`]);
    expect(view.regularGaps.join(' | ')).toMatch(new RegExp(`Toán phiếu ${RUN}: còn thiếu 2 cột thường xuyên`));
    const row = view.students.find((r) => r.studentId === s1.id)!;
    expect(row.entry).toMatchObject({ conductLevel: 'TOT', comment: COMMENT });
    expect(row.preview.subjects.find((x) => x.name === `Toán phiếu ${RUN}`)!.tx.map((c) => c.text)).toEqual(['7,5']);
    expect(JSON.stringify(view)).not.toContain(`GK-E53-${RUN}`); // không lộ đợt nháp
    // BGH chỉ xem.
    const bgh = (await principal.get(classPath(mid.id)).expect(200)).body as ReportClassDto;
    expect(bgh).toMatchObject({ view: 'PRINCIPAL', canEdit: false, canSend: false });
    // Giáo viên bộ môn không phải chủ nhiệm: 403 ở mọi route của GVCN.
    for (const [method, path] of [
      ['get', classPath(mid.id)],
      ['get', `${classPath(mid.id)}/cards`],
      ['post', `${classPath(mid.id)}/send`],
      ['post', `${classPath(mid.id)}/remind`],
    ] as const) {
      await teacher[method](path).send({}).expect(403);
    }
  });

  it('gửi phiếu: bản chụp phiên bản 1 + thông báo web không kèm điểm; đợt cuối kỳ chưa công bố tổng kết → 409', async () => {
    await homeroom.post(`${classPath(term.id)}/send`).send({}).expect(409);
    const res = (await homeroom.post(`${classPath(mid.id)}/send`).send({}).expect(200)).body as ReportSendResultDto;
    expect(res).toEqual({ created: 2, updated: 0, unchanged: 0 });
    expect(await prisma.reportCardVersion.count({ where: { card: { periodId: BigInt(mid.id) }, version: 1 } })).toBe(2);
    const notes = await prisma.notification.findMany({ where: { userId: { in: [BigInt(s1.id), BigInt(s2.id)] }, title: { contains: 'Phiếu liên lạc' } } });
    expect(notes).toHaveLength(2);
    for (const n of notes) {
      expect(n.channel).toBe('web');
      expect(`${n.title} ${n.body}`).not.toMatch(/7,5|\b8\b|Tốt|Khá/);
    }
    // Gửi lại khi không đổi gì: không tạo phiên bản mới.
    expect((await homeroom.post(`${classPath(mid.id)}/send`).send({}).expect(200)).body).toEqual({ created: 0, updated: 0, unchanged: 2 });
  });

  it('sửa điểm đã công bố → "có thay đổi" → gửi lại phiên bản 2; xác nhận phiên bản cũ → 409; xác nhận đúng phiên bản; lần hai → 409', async () => {
    const student = await loginAs(s1.email);
    const v1 = (await student.get(`/report-cards/me/${mid.id}`).expect(200)).body as MyReportCardDto;
    expect(v1.version).toBe(1);
    expect(v1.data.subjects.find((x) => x.name === `Toán phiếu ${RUN}`)!.tx[0]!.text).toBe('7,5');

    await resetLimits();
    await homeroom.put(`/scores/assessments/${tx.id}/classes/${classId}`).send({ entries: [{ studentId: s1.id, value: '9' }] }).expect(200);
    const changed = (await homeroom.get(classPath(mid.id)).expect(200)).body as ReportClassDto;
    expect(changed.students.find((r) => r.studentId === s1.id)!.changed).toBe(true);
    expect(changed.students.find((r) => r.studentId === s2.id)!.changed).toBe(false);
    expect((await homeroom.post(`${classPath(mid.id)}/send`).send({ studentIds: [s1.id] }).expect(200)).body).toEqual({ created: 0, updated: 1, unchanged: 0 });

    await student.post(`/report-cards/me/${mid.id}/ack`).send({ relation: 'MOTHER', comment: PARENT_NOTE, version: 1 }).expect(409);
    const acked = (await student.post(`/report-cards/me/${mid.id}/ack`).send({ relation: 'MOTHER', comment: PARENT_NOTE, version: 2 }).expect(200)).body as MyReportCardDto;
    expect(acked.version).toBe(2);
    expect(acked.ack).toMatchObject({ relation: 'MOTHER', comment: PARENT_NOTE, current: true });
    expect(acked.ack!.sentence).toMatch(new RegExp(`Tôi là MẸ của học sinh ${s1.name} lớp 10R${RUN} đã xem phiếu liên lạc Đợt 1 ${RUN}`));
    await student.post(`/report-cards/me/${mid.id}/ack`).send({ relation: 'FATHER', version: 2 }).expect(409);

    const list = (await student.get('/report-cards/me').expect(200)).body as MyReportCardsDto;
    expect(list.items.find((i) => i.periodId === mid.id)).toMatchObject({ version: 2, acked: true });
    // GVCN thấy quan hệ và giờ.
    const view = (await homeroom.get(classPath(mid.id)).expect(200)).body as ReportClassDto;
    expect(view.students.find((r) => r.studentId === s1.id)!.ack).toMatchObject({ relation: 'MOTHER', version: 2, current: true });
    // In: phiên bản hiện hành của cả lớp.
    const cards = (await homeroom.get(`${classPath(mid.id)}/cards`).expect(200)).body as { studentId: string; version: number }[];
    const versionOf = new Map(cards.map((c) => [c.studentId, c.version]));
    expect(cards).toHaveLength(2);
    expect([versionOf.get(s1.id), versionOf.get(s2.id)]).toEqual([2, 1]);
  });

  it('nhắc em chưa xác nhận (kênh web, một lần/ngày); BGH xem tiến độ chỉ số lượng; học sinh không đọc phiếu của bạn', async () => {
    const r = (await homeroom.post(`${classPath(mid.id)}/remind`).expect(200)).body as { reminded: number };
    expect(r.reminded).toBe(1);
    expect(await prisma.notification.count({ where: { userId: BigInt(s2.id), title: { startsWith: 'Nhắc xem phiếu liên lạc' }, channel: 'web' } })).toBe(1);
    await homeroom.post(`${classPath(mid.id)}/remind`).expect(429);

    const progress = (await principal.get(`/report-periods/${mid.id}/progress`).expect(200)).body as ReportProgressDto;
    expect(progress.classes.find((c) => c.classId === classId)).toMatchObject({ students: 2, sent: 2, acked: 1 });
    await homeroom.get(`/report-periods/${mid.id}/progress`).expect(403);
    await (await loginAs(ADMIN)).get(classPath(mid.id)).expect(403);

    const other = await loginAs(s2.email);
    const mine = (await other.get(`/report-cards/me/${mid.id}`).expect(200)).body as MyReportCardDto;
    expect(mine.data.student.id).toBe(s2.id);
    expect(JSON.stringify(mine)).not.toContain(s1.name);
    await homeroom.get(`/report-cards/me/${mid.id}`).expect(403);
  });

  it('đợt đã có phiếu không xoá được, chỉ sửa tên/hạn/ghi chú; phiếu không sửa/xoá được ở CSDL; audit không có điểm, nhận xét, ý kiến', async () => {
    await principal.delete(`/report-periods/${mid.id}`).expect(409);
    await principal.patch(`/report-periods/${mid.id}`).send({ fromDate: sem1.end }).expect(409);
    await principal.patch(`/report-periods/${mid.id}`).send({ note: 'Nhớ in phiếu' }).expect(200);
    const sent = { card: { periodId: BigInt(mid.id) } };
    await expect(prisma.reportCardVersion.updateMany({ where: sent, data: { comment: 'sửa' } })).rejects.toThrow();
    await expect(prisma.reportCardVersion.deleteMany({ where: sent })).rejects.toThrow();
    await expect(prisma.reportCardSubject.updateMany({ where: { cardVersion: sent }, data: { average: 10 } })).rejects.toThrow();
    await expect(prisma.reportCardRegularScore.deleteMany({ where: { subject: { cardVersion: sent } } })).rejects.toThrow();
    await expect(prisma.reportAck.deleteMany({ where: { cardVersion: sent } })).rejects.toThrow();

    const audits = await prisma.auditLog.findMany({ where: { action: { startsWith: 'report_' }, createdAt: { gte: startedAt } } });
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(['report_period.create', 'report_period.update', 'report_card.entries', 'report_card.send', 'report_card.ack', 'report_card.remind']),
    );
    const text = JSON.stringify(audits.map((a) => a.payload));
    for (const secret of [COMMENT, PARENT_NOTE, '7,5', '"9"', 'TOT', 'KHA']) expect(text).not.toContain(secret);
  });

  it('năm học đã kết thúc: chỉ xem, không nhập, không gửi', async () => {
    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: 10 } });
    const y = await prisma.schoolYear.create({
      data: { name: `E53-${RUN}`, startDate: new Date('2001-09-05T00:00:00Z'), endDate: new Date('2002-05-31T00:00:00Z'), isCurrent: false },
    });
    oldYear = y.id;
    const sem = await prisma.semester.create({
      data: { schoolYearId: y.id, number: 1, startDate: new Date('2001-09-05T00:00:00Z'), endDate: new Date('2002-01-15T00:00:00Z') },
    });
    const cls = await prisma.schoolClass.create({ data: { section: `Z${RUN}`, gradeId: grade.id, schoolYearId: y.id, homeroomTeacherId: BigInt(tH.id) } });
    await prisma.classEnrollment.create({ data: { studentId: BigInt(s1.id), classId: cls.id } });
    const p = await prisma.reportPeriod.create({
      data: { semesterId: sem.id, name: `Cũ ${RUN}`, kind: 'MID', fromDate: sem.startDate, toDate: sem.endDate, createdBy: BigInt(tH.id) },
    });
    periodIds.push(p.id);
    await principal.post('/report-periods').send({ semesterId: sem.id.toString(), name: `Mới ${RUN}`, kind: 'MID', fromDate: '2001-09-05', toDate: '2001-10-01' }).expect(409);
    const path = `/report-periods/${p.id}/classes/${cls.id}`;
    const view = (await homeroom.get(path).expect(200)).body as ReportClassDto;
    expect(view).toMatchObject({ canEdit: false, canSend: false });
    expect(view.readOnlyReason).toBeTruthy();
    await homeroom.put(`${path}/entries`).send({ entries: [{ studentId: s1.id, absencesExcused: 0, absencesUnexcused: 0, conductLevel: null }] }).expect(409);
    await homeroom.post(`${path}/send`).send({}).expect(409);
  });
});
