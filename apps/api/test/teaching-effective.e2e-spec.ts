// Bước 52 – "đang dạy lớp" tính theo học kỳ ở mọi nơi; khoá giáo viên chủ nhiệm phải xác nhận; cảnh báo lớp thiếu chủ nhiệm.
// Dựng tình huống bằng `reassign` của bước 36 (học kỳ II do giáo viên mới dạy), rồi đặt hôm nay vào học kỳ II bằng dữ liệu học
// kỳ của CSDL test (không đổi đồng hồ máy): HK I kết thúc hôm qua, HK II bắt đầu hôm nay, cả hai trong năm học, không chồng nhau.
// Ngày học kỳ được khôi phục trong afterAll (try/finally, kể cả khi test lỗi); dữ liệu tạo mang hậu tố RUN và được dọn.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  TEACHING_CONFIRM_REQUIRED,
  vnDateOf,
  type BulkUserActionResultDto,
  type ClassDto,
  type InboxDto,
  type QuizAvailableDto,
  type QuizEditDto,
  type SchoolOverviewDto,
  type TermSummaryDto,
} from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { AnnouncementsService } from './../src/features/announcements/announcements.service.js';
import { hashPassword } from './../src/features/auth/password.js';
import { audienceRecipients } from './../src/features/notifications/audience-recipients.js';
import { UsersService } from './../src/features/users/users.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { resetLimits } from './reset-limits.js';
import { newLogin } from '../src/features/users/user-emails.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const ADMIN = 'admin@pvh.edu.vn';
const RUN = String(Date.now()).slice(-6);
const DAY = 86_400_000;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * DAY).toISOString().slice(0, 10);
const at = (day: string) => new Date(`${day}T00:00:00Z`);
const TODAY = vnDateOf(); // "hôm nay" theo giờ Việt Nam, như currentSemester

type Agent = ReturnType<typeof request.agent>;
type Person = { id: bigint; email: string; fullName: string };

describe('Đang dạy lớp theo học kỳ, lớp thiếu chủ nhiệm hoạt động (bước 52, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let principal: Agent;
  let admin: Agent;
  let yearId: bigint;
  let yearStart: string;
  let yearEnd: string;
  let sem1: bigint;
  let sem2: bigint;
  let savedSems: { id: bigint; startDate: Date; endDate: Date }[] = [];
  let classX: bigint; // lớp đổi giáo viên giữa năm, không chủ nhiệm (NONE), có một học sinh
  let classZ: bigint; // chủ nhiệm tC (khoá từng người)
  let classW: bigint; // chủ nhiệm tD (khoá hàng loạt)
  let classXName: string;
  let subject: bigint;
  let subjectName: string;
  let tA: Person; // giáo viên cũ (HK I)
  let tB: Person; // giáo viên mới (HK II)
  let tC: Person;
  let tD: Person;
  let student: Person;
  let assignmentId: bigint;
  let oldQuizTitle: string;
  const userIds: bigint[] = [];

  async function loginAs(email: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: email, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e52.${code.toLowerCase()}@pvh.edu.vn`;
    const fullName = `${role === 'TEACHER' ? 'GV' : 'HS'} ${code}`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER' ? { teacherProfile: { create: { teacherCode: code } } } : { studentProfile: { create: { studentCode: code } } }),
      },
    });
    userIds.push(user.id);
    return { id: user.id, email, fullName };
  }

  // Đặt ngày hai học kỳ: `split` = ngày bắt đầu học kỳ II (HK I kết thúc hôm trước).
  async function splitSemestersAt(split: string) {
    await prisma.semester.update({ where: { id: sem1 }, data: { startDate: at(yearStart), endDate: at(shift(split, -1)) } });
    await prisma.semester.update({ where: { id: sem2 }, data: { startDate: at(split), endDate: at(yearEnd) } });
  }

  const quizBody = (title: string) => ({
    title: `${title} ${RUN}`,
    subjectId: subject.toString(),
    gradeLevel: 11,
    audience: 'CLASS',
    gradeLevels: [],
    classIds: [classX.toString()],
  });
  const QUESTIONS = [{ content: '<p>Câu một</p>', explanation: null, options: [{ content: 'A', correct: true }, { content: 'B', correct: false }] }];
  const announce = (agent: Agent, title: string) =>
    agent.post('/announcements').send({ title: `${title} ${RUN}`, content: `<p>${title}</p>`, audience: 'CLASS', classId: classX.toString() });
  const inboxTitles = async (agent: Agent) =>
    ((await agent.get('/announcements/inbox').expect(200)).body as InboxDto).items.filter((i) => i.kind === 'ANNOUNCEMENT' && i.title.endsWith(RUN)).map((i) => i.title.replace(` ${RUN}`, ''));

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    await resetLimits(app);
    principal = await loginAs(PRINCIPAL);
    admin = await loginAs(ADMIN);
    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    yearId = year.id;
    yearStart = year.startDate.toISOString().slice(0, 10);
    yearEnd = year.endDate.toISOString().slice(0, 10);
    [sem1, sem2] = [year.semesters[0]!.id, year.semesters[1]!.id];
    savedSems = year.semesters.map((x) => ({ id: x.id, startDate: x.startDate, endDate: x.endDate }));
    // Giai đoạn 1: hôm nay thuộc HK I, HK II bắt đầu sau 10 ngày.
    await splitSemestersAt(shift(TODAY, 10));

    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: 11 } });
    tA = await makeUser('TEACHER', `GVA${RUN}`);
    tB = await makeUser('TEACHER', `GVB${RUN}`);
    tC = await makeUser('TEACHER', `GVC${RUN}`);
    tD = await makeUser('TEACHER', `GVD${RUN}`);
    student = await makeUser('STUDENT', `HSX${RUN}`);
    classXName = `11T${RUN}`;
    classX = (await prisma.schoolClass.create({ data: { section: classXName.slice(2), gradeId: grade.id, schoolYearId: yearId } })).id;
    classZ = (await prisma.schoolClass.create({ data: { section: `U${RUN}`, gradeId: grade.id, schoolYearId: yearId, homeroomTeacherId: tC.id } })).id;
    classW = (await prisma.schoolClass.create({ data: { section: `V${RUN}`, gradeId: grade.id, schoolYearId: yearId, homeroomTeacherId: tD.id } })).id;
    subjectName = `Môn hiệu lực ${RUN}`;
    subject = (await prisma.subject.create({ data: { code: `H${RUN}`, name: subjectName } })).id;
    await prisma.classEnrollment.create({ data: { studentId: student.id, classId: classX } });
    assignmentId = (await prisma.teachingAssignment.create({ data: { classId: classX, subjectId: subject, teacherId: tA.id, periodsPerWeek: 2 } })).id;
  });

  afterAll(async () => {
    try {
      await withHistoryPurge(prisma, (tx) => tx.announcement.deleteMany({ where: { title: { endsWith: RUN } } }));
      await prisma.quiz.deleteMany({ where: { subjectId: subject } });
      await prisma.teachingAssignment.deleteMany({ where: { subjectId: subject } });
      await prisma.classEnrollment.deleteMany({ where: { classId: { in: [classX, classZ, classW] } } });
      await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.emailDelivery.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { targetId: { in: userIds } }] } });
      await prisma.userToken.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.schoolClass.deleteMany({ where: { id: { in: [classX, classZ, classW] } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.subject.deleteMany({ where: { id: subject } });
    } finally {
      for (const x of savedSems) await prisma.semester.update({ where: { id: x.id }, data: { startDate: x.startDate, endDate: x.endDate } });
      await app.close();
    }
  });

  it('học kỳ I: giáo viên cũ giao trắc nghiệm, gửi thông báo; đổi giáo viên từ học kỳ II bằng reassign', async () => {
    const teacherA = await loginAs(tA.email);
    oldQuizTitle = `Ôn tập HK I ${RUN}`;
    const quiz = (await teacherA.post('/quizzes').send(quizBody('Ôn tập HK I')).expect(201)).body as QuizEditDto;
    await teacherA.put(`/quizzes/${quiz.id}/questions`).send({ questions: QUESTIONS }).expect(200);
    await teacherA.post(`/quizzes/${quiz.id}/status`).send({ status: 'PUBLISHED' }).expect(200);
    await announce(teacherA, 'Của GV cũ').expect(201);
    await announce(principal, 'BGH trước khi đổi').expect(201);
    expect(await inboxTitles(teacherA)).toEqual(expect.arrayContaining(['Của GV cũ', 'BGH trước khi đổi']));

    await principal
      .post(`/teaching/assignments/${assignmentId}/reassign`)
      .send({ teacherId: tB.id.toString(), fromSemesterId: sem2.toString(), reason: 'Đổi giáo viên từ HK II' })
      .expect(200);
    const rows = await prisma.teachingAssignment.findMany({ where: { classId: classX, subjectId: subject }, orderBy: { semesterId: 'asc' } });
    expect(rows.map((r) => [r.semesterId, r.teacherId])).toEqual([
      [sem1, tA.id],
      [sem2, tB.id],
    ]);
  });

  it('sang học kỳ II (hôm nay): giáo viên cũ không giao bài/thông báo mới, không nhận, không xem thời khoá biểu lớp; giáo viên mới có đủ', async () => {
    await splitSemestersAt(TODAY);
    const teacherA = await loginAs(tA.email);
    const teacherB = await loginAs(tB.email);
    const handover = new RegExp(`Từ Học kỳ II, lớp ${classXName} môn ${subjectName} do ${tB.fullName} dạy`);

    // Trắc nghiệm mới.
    const quizA = await teacherA.post('/quizzes').send(quizBody('GV cũ HK II')).expect(403);
    expect(quizA.body.message).toMatch(handover);
    await teacherB.post('/quizzes').send(quizBody('GV mới HK II')).expect(201);
    const formA = (await teacherA.get('/quizzes/form-options').expect(200)).body as { subjects: { id: string }[] };
    expect(formA.subjects.some((s) => s.id === subject.toString())).toBe(false);

    // Thông báo lớp.
    const annA = await announce(teacherA, 'GV cũ HK II').expect(403);
    expect(annA.body.message).toMatch(handover);
    await announce(teacherB, 'GV mới HK II').expect(201);
    await announce(principal, 'BGH sau khi đổi').expect(201);
    const recipients = await audienceRecipients(prisma, { audience: 'CLASS', classId: classX, gradeLevel: null });
    expect(recipients).toContain(tB.id);
    expect(recipients).not.toContain(tA.id);
    expect(recipients).toContain(student.id);

    // Hộp thông báo: giáo viên cũ chỉ còn thông báo do chính mình gửi; giáo viên mới thấy mọi thông báo lớp.
    expect((await inboxTitles(teacherA)).sort()).toEqual(['Của GV cũ']);
    expect(await inboxTitles(teacherB)).toEqual(expect.arrayContaining(['Của GV cũ', 'BGH trước khi đổi', 'GV mới HK II', 'BGH sau khi đổi']));

    // find_audience của AI: chỉ not_found, không nêu tên người dạy mới.
    const users = app.get(UsersService);
    const match = await app.get(AnnouncementsService).findAudience((await users.findAuthUserByEmail(tA.email))!, `lớp ${classXName}`);
    expect(match.status).toBe('not_found');
    expect(JSON.stringify(match)).not.toContain(tB.fullName);
    const matchB = await app.get(AnnouncementsService).findAudience((await users.findAuthUserByEmail(tB.email))!, `lớp ${classXName}`);
    expect(matchB.status).toBe('ok');

    // Thời khoá biểu lớp qua quyền "dạy lớp".
    await teacherA.get(`/timetable/view/class/${classX}`).expect(403);
    await teacherB.get(`/timetable/view/class/${classX}`).expect(200);

    // Học sinh vẫn thấy bài và thông báo giao trước đó.
    const hs = await loginAs(student.email);
    const quizzes = (await hs.get('/quizzes/available').expect(200)).body as QuizAvailableDto[];
    expect(quizzes.map((q) => q.title)).toContain(oldQuizTitle);
    expect(await inboxTitles(hs)).toEqual(expect.arrayContaining(['Của GV cũ', 'BGH trước khi đổi', 'GV mới HK II', 'BGH sau khi đổi']));
  });

  it('bỏ vai trò Giáo viên: chỉ còn phân công học kỳ đã qua → không chặn; còn phân công đang hiệu lực → 409', async () => {
    const blocked = await admin.patch(`/users/${tB.id}`).send({ roles: ['EDITOR'] }).expect(409);
    expect(blocked.body.message).toMatch(/1 phân công giảng dạy đang hiệu lực/);
    await admin.patch(`/users/${tA.id}`).send({ roles: ['EDITOR'] }).expect(200);
  });

  it('khoá giáo viên chủ nhiệm: thiếu xác nhận → 409 nêu lớp và hậu quả; có xác nhận → khoá, Học vụ báo INACTIVE, tổng quan BGH đếm đúng', async () => {
    const before = ((await principal.get('/system/overview').expect(200)).body as SchoolOverviewDto).classesWithoutHomeroom;
    const ask = await admin.patch(`/users/${tC.id}/status`).send({ status: 'LOCKED' }).expect(409);
    expect(ask.body.code).toBe(TEACHING_CONFIRM_REQUIRED);
    expect(ask.body.message).toMatch(new RegExp(`Lớp 11U${RUN} sẽ không có chủ nhiệm hoạt động: không ai nhập được rèn luyện`));
    expect((await prisma.user.findUniqueOrThrow({ where: { id: tC.id } })).status).toBe('ACTIVE');

    await admin.patch(`/users/${tC.id}/status`).send({ status: 'LOCKED', confirmTeaching: true }).expect(200);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: tC.id } })).status).toBe('LOCKED');
    const classes = (await principal.get(`/academic/classes?schoolYearId=${yearId}`).expect(200)).body as ClassDto[];
    expect(classes.find((c) => c.id === classZ.toString())).toMatchObject({ homeroomProblem: 'INACTIVE', homeroomProblemText: `Chủ nhiệm đã bị khoá (${tC.fullName})` });
    expect(classes.find((c) => c.id === classX.toString())).toMatchObject({ homeroomProblem: 'NONE', homeroomProblemText: 'Chưa có chủ nhiệm' });
    expect(classes.find((c) => c.id === classW.toString())).toMatchObject({ homeroomProblem: null });
    const after = ((await principal.get('/system/overview').expect(200)).body as SchoolOverviewDto).classesWithoutHomeroom;
    expect(after).toBe(before + 1);

    // Gán chủ nhiệm mới thì hết cảnh báo.
    await principal.patch(`/academic/classes/${classZ}`).send({ homeroomTeacherId: tB.id.toString() }).expect(200);
    const fixed = (await principal.get(`/academic/classes?schoolYearId=${yearId}`).expect(200)).body as ClassDto[];
    expect(fixed.find((c) => c.id === classZ.toString())).toMatchObject({ homeroomProblem: null });
  });

  it('khoá hàng loạt: khoá ngay (không hỏi), kết quả có lớp bị ảnh hưởng', async () => {
    const res = (await admin.post('/users/bulk-action').send({ action: 'lock', userIds: [tD.id.toString()], password: PASSWORD }).expect(200))
      .body as BulkUserActionResultDto;
    expect(res.done).toBe(1);
    expect(res.skipped).toEqual([]);
    expect(res.affectedClasses).toEqual([{ classId: classW.toString(), className: `11V${RUN}`, teacherName: tD.fullName }]);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: tD.id } })).status).toBe('LOCKED');
  });

  it('Tổng kết liệt kê trước lớp không chốt được vì thiếu chủ nhiệm hoạt động', async () => {
    const summary = (await principal.get(`/term-results/summary?schoolYearId=${yearId}&semesterId=${sem2}`).expect(200)).body as TermSummaryDto;
    const x = summary.blockedClasses.find((c) => c.classId === classX.toString());
    expect(x).toMatchObject({ className: classXName, problem: 'NONE', problemText: 'Chưa có chủ nhiệm', missingConduct: 1 });
    // Lớp không có học sinh (11V) không bị liệt kê dù chủ nhiệm đã khoá.
    expect(summary.blockedClasses.some((c) => c.classId === classW.toString())).toBe(false);
  });
});
