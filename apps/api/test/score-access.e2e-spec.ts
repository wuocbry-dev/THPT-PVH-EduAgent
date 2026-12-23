// Bước 53 – ma trận "giáo viên môn A không đọc được điểm môn B" trên MỌI đường đọc điểm.
// Dữ liệu: T1 dạy Toán lớp A1; T2 dạy Văn A1 và chủ nhiệm A1; T3 dạy Văn A2; T4 dạy Toán A2 chỉ học kỳ I, T5 học kỳ II (đổi
// giáo viên giữa năm). Mỗi lớp–môn có một đợt thường xuyên đã công bố và một đợt còn nháp.
// Danh sách route lấy từ ROUTES (GET có tiền tố điểm): route đọc điểm mới quên khai ở READ_URLS thì test đỏ.
// Dữ liệu tạo mang hậu tố RUN và được dọn khi xong.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { AssessmentDto, GradebookDto, StudentReportDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { ROUTES } from './routes.js';
import { newLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const ADMIN = 'admin@pvh.edu.vn';
const RUN = String(Date.now()).slice(-6);
const SCORE_PREFIXES = ['/scores', '/term-results', '/conduct', '/report-periods', '/report-cards'];

type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string };

// Ngữ cảnh để điền tham số route: "đích" là dữ liệu mà người gọi KHÔNG được đọc.
interface Target {
  classId: string;
  subjectId: string;
  semesterId: string;
  studentId: string;
  assessmentId: string;
  schoolYearId: string;
  periodId: string; // đợt báo điểm (bước 53)
}

// Mỗi route đọc điểm → URL nhắm vào đích. `null` kèm lý do: route không trả điểm của ai (cấu hình, của chính mình).
// `deny`: route theo lớp/học sinh của đích, người không phụ trách phải nhận đúng 403 (phiếu liên lạc không chứa mã đợt để dò).
const READ_URLS: Record<string, ((t: Target) => string) | { none: string } | { deny: (t: Target) => string }> = {
  'GET /scores/context': () => '/scores/context',
  'GET /scores/progress': (t) => `/scores/progress?semesterId=${t.semesterId}`,
  'GET /scores/assessments': (t) => `/scores/assessments?semesterId=${t.semesterId}&subjectId=${t.subjectId}&classId=${t.classId}`,
  'GET /scores/assessments/:id/cancel-preview': (t) => `/scores/assessments/${t.assessmentId}/cancel-preview`,
  'GET /scores/assessments/:id/classes/:classId': (t) => `/scores/assessments/${t.assessmentId}/classes/${t.classId}`,
  'GET /scores/assessments/:id/classes/:classId/template': (t) => `/scores/assessments/${t.assessmentId}/classes/${t.classId}/template`,
  'GET /scores/me': () => '/scores/me',
  'GET /scores/students/:studentId/report': (t) => `/scores/students/${t.studentId}/report`,
  'GET /scores/gradebook': (t) => `/scores/gradebook?classId=${t.classId}&subjectId=${t.subjectId}&semesterId=${t.semesterId}`,
  'GET /scores/gradebook/export': (t) => `/scores/gradebook/export?classId=${t.classId}&subjectId=${t.subjectId}&semesterId=${t.semesterId}`,
  'GET /scores/classes/:classId/summary': (t) => `/scores/classes/${t.classId}/summary?semesterId=${t.semesterId}`,
  'GET /scores/classes/:classId/summary/export': (t) => `/scores/classes/${t.classId}/summary/export?semesterId=${t.semesterId}`,
  'GET /scores/stats': (t) => `/scores/stats?semesterId=${t.semesterId}`,
  'GET /scores/formula': { none: 'công thức ĐTB, không chứa điểm của ai' },
  'GET /scores/ranking': { none: 'quy tắc xếp loại, không chứa kết quả của ai' },
  'GET /scores/locks': () => '/scores/locks',
  'GET /scores/adjustments': () => '/scores/adjustments',
  'GET /scores/adjustments/reopens': () => '/scores/adjustments/reopens',
  'GET /conduct/classes/:classId': (t) => `/conduct/classes/${t.classId}?semesterId=${t.semesterId}`,
  'GET /term-results/me': () => '/term-results/me',
  'GET /term-results/summary': (t) => `/term-results/summary?schoolYearId=${t.schoolYearId}&semesterId=${t.semesterId}`,
  'GET /term-results/summary/export': (t) => `/term-results/summary/export?schoolYearId=${t.schoolYearId}&semesterId=${t.semesterId}`,
  'GET /term-results/classes/:classId': (t) => `/term-results/classes/${t.classId}?semesterId=${t.semesterId}`,
  'GET /term-results/classes/:classId/export': (t) => `/term-results/classes/${t.classId}/export?semesterId=${t.semesterId}`,
  'GET /term-results/students/:studentId': (t) => `/term-results/students/${t.studentId}`,
  'GET /report-periods': (t) => `/report-periods?schoolYearId=${t.schoolYearId}`,
  'GET /report-periods/:id/progress': (t) => `/report-periods/${t.periodId}/progress`,
  'GET /report-periods/:id/classes/:classId': { deny: (t) => `/report-periods/${t.periodId}/classes/${t.classId}` },
  'GET /report-periods/:id/classes/:classId/cards': { deny: (t) => `/report-periods/${t.periodId}/classes/${t.classId}/cards` },
  'GET /report-cards/me': () => '/report-cards/me',
  'GET /report-cards/me/:periodId': (t) => `/report-cards/me/${t.periodId}`,
};

const isBinary = (url: string) => /\/(export|template)(\?|$)/.test(url);

describe('Quyền xem điểm ở mọi đường đọc (bước 53, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let limits: RateLimitService;
  let yearId: bigint;
  let sem1: { id: string; start: string };
  let sem2: { id: string; start: string };
  let math: string;
  let lit: string;
  let classA1: string;
  let classA2: string;
  let t1: Person;
  let t2: Person;
  let t3: Person;
  let t4: Person;
  let t5: Person;
  let s1: Person;
  let s2: Person;
  const userIds: bigint[] = [];
  // code của đợt: [lớp–môn] → { pub, draft }
  const codes = new Map<string, { pub: AssessmentDto; draft: AssessmentDto }>();
  let periodId: string;

  async function loginAs(email: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: email, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string, classId?: string): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e53.${code.toLowerCase()}@pvh.edu.vn`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: role === 'TEACHER' ? `GV ${code}` : `HS ${code}`,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER'
          ? { teacherProfile: { create: { teacherCode: code } } }
          : { studentProfile: { create: { studentCode: code, enrollments: { create: { classId: BigInt(classId!) } } } } }),
      },
    });
    userIds.push(user.id);
    return { id: user.id.toString(), email };
  }

  async function resetReads(...people: { id: string }[]) {
    for (const p of people) for (const name of ['score-read', 'score-export', 'score-write']) await limits.reset(name, p.id);
  }

  // Một đợt thường xuyên có điểm của học sinh; `publish` thì công bố.
  async function txWithScore(teacher: Agent, classId: string, subjectId: string, studentId: string, publish: boolean): Promise<AssessmentDto> {
    const a = (await teacher.post('/scores/assessments').send({ type: 'THUONG_XUYEN', semesterId: sem1.id, subjectId, classId, testDate: sem1.start }).expect(201))
      .body as AssessmentDto;
    await teacher.put(`/scores/assessments/${a.id}/classes/${classId}`).send({ entries: [{ studentId, value: '7' }] }).expect(200);
    if (publish) await teacher.post(`/scores/assessments/${a.id}/classes/${classId}/publish`).expect(200);
    return a;
  }

  const targetOf = (classId: string, subjectId: string, studentId: string): Target => ({
    classId,
    subjectId,
    semesterId: sem1.id,
    studentId,
    assessmentId: codes.get(`${classId}:${subjectId}`)!.pub.id,
    schoolYearId: yearId.toString(),
    periodId,
  });
  const secretsOf = (classId: string, subjectId: string) => {
    const c = codes.get(`${classId}:${subjectId}`)!;
    return [c.pub.code, c.draft.code];
  };

  // Mọi route đọc điểm nhắm vào `target`: 403/404, hoặc 200 nhưng không lộ mã đợt nào của đích. Xuất Excel/mẫu: luôn 403.
  async function assertNoLeak(agent: Agent, who: Person | null, target: Target, secrets: string[]) {
    for (const [route, build] of Object.entries(READ_URLS)) {
      if ('none' in build) continue;
      if (who) await resetReads(who);
      if ('deny' in build) {
        const url = build.deny(target);
        const res = await agent.get(url);
        expect([`${route} → ${url}`, res.status]).toEqual([`${route} → ${url}`, 403]);
        continue;
      }
      const url = build(target);
      const res = await agent.get(url);
      const label = `${route} → ${url}`;
      if (isBinary(url)) {
        expect([label, res.status]).toEqual([label, 403]);
        continue;
      }
      if (res.status === 403 || res.status === 404) continue;
      expect([label, res.status]).toEqual([label, 200]);
      for (const s of secrets) expect([label, res.text.includes(s)]).toEqual([label, false]);
    }
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    limits = app.get(RateLimitService);

    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    yearId = year.id;
    sem1 = { id: year.semesters[0]!.id.toString(), start: year.semesters[0]!.startDate.toISOString().slice(0, 10) };
    sem2 = { id: year.semesters[1]!.id.toString(), start: year.semesters[1]!.startDate.toISOString().slice(0, 10) };
    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: 11 } });
    math = (await prisma.subject.create({ data: { code: `MT${RUN}`, name: `Toán quyền ${RUN}` } })).id.toString();
    lit = (await prisma.subject.create({ data: { code: `VN${RUN}`, name: `Văn quyền ${RUN}` } })).id.toString();
    t1 = await makeUser('TEACHER', `T1Q${RUN}`);
    t2 = await makeUser('TEACHER', `T2Q${RUN}`);
    t3 = await makeUser('TEACHER', `T3Q${RUN}`);
    t4 = await makeUser('TEACHER', `T4Q${RUN}`);
    t5 = await makeUser('TEACHER', `T5Q${RUN}`);
    classA1 = (await prisma.schoolClass.create({ data: { section: `Q${RUN}`, gradeId: grade.id, schoolYearId: yearId, homeroomTeacherId: BigInt(t2.id) } })).id.toString();
    classA2 = (await prisma.schoolClass.create({ data: { section: `W${RUN}`, gradeId: grade.id, schoolYearId: yearId } })).id.toString();
    s1 = await makeUser('STUDENT', `S1Q${RUN}`, classA1);
    s2 = await makeUser('STUDENT', `S2Q${RUN}`, classA2);
    const assign = (classId: string, subjectId: string, teacherId: string, semesterId: string | null = null) => ({
      classId: BigInt(classId),
      subjectId: BigInt(subjectId),
      teacherId: BigInt(teacherId),
      semesterId: semesterId ? BigInt(semesterId) : null,
      periodsPerWeek: 2,
    });
    await prisma.teachingAssignment.createMany({
      data: [
        assign(classA1, math, t1.id),
        assign(classA1, lit, t2.id),
        assign(classA2, lit, t3.id),
        assign(classA2, math, t4.id, sem1.id),
        assign(classA2, math, t5.id, sem2.id),
      ],
    });
    await resetReads(t1, t2, t3, t4, t5);
    const pairs: [Person, string, string, Person][] = [
      [t1, classA1, math, s1],
      [t2, classA1, lit, s1],
      [t3, classA2, lit, s2],
      [t4, classA2, math, s2],
    ];
    for (const [t, classId, subjectId, st] of pairs) {
      const agent = await loginAs(t.email);
      const pub = await txWithScore(agent, classId, subjectId, st.id, true);
      const draft = await txWithScore(agent, classId, subjectId, st.id, false);
      codes.set(`${classId}:${subjectId}`, { pub, draft });
    }
    // Bước 53: một đợt báo điểm giữa kỳ, chủ nhiệm A1 gửi phiếu cho lớp.
    const principal = await loginAs(PRINCIPAL);
    const sem1End = (await prisma.semester.findUniqueOrThrow({ where: { id: BigInt(sem1.id) } })).endDate.toISOString().slice(0, 10);
    periodId = (
      await principal.post('/report-periods').send({ semesterId: sem1.id, name: `Đợt quyền ${RUN}`, kind: 'MID', fromDate: sem1.start, toDate: sem1End }).expect(201)
    ).body.id;
    await (await loginAs(t2.email)).post(`/report-periods/${periodId}/classes/${classA1}/send`).send({}).expect(200);
  });

  afterAll(async () => {
    const classes = [BigInt(classA1), BigInt(classA2)];
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.reportAck.deleteMany({ where: { cardVersion: { card: { periodId: BigInt(periodId) } } } }),
      prisma.reportCardRegularScore.deleteMany({ where: { subject: { cardVersion: { card: { periodId: BigInt(periodId) } } } } }),
      prisma.reportCardSubject.deleteMany({ where: { cardVersion: { card: { periodId: BigInt(periodId) } } } }),
      prisma.reportCardVersion.deleteMany({ where: { card: { periodId: BigInt(periodId) } } }),
      prisma.reportCard.deleteMany({ where: { periodId: BigInt(periodId) } }),
    ]);
    await prisma.reportPeriod.deleteMany({ where: { id: BigInt(periodId) } });
    const aIds = (await prisma.assessment.findMany({ where: { subjectId: { in: [BigInt(math), BigInt(lit)] } }, select: { id: true } })).map((a) => a.id);
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.scoreHistory.deleteMany({ where: { assessmentId: { in: aIds } } }),
    ]);
    await prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.assessment.deleteMany({ where: { id: { in: aIds } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { targetType: 'assessment', targetId: { in: aIds } }] } });
    await prisma.teachingAssignment.deleteMany({ where: { classId: { in: classes } } });
    await prisma.classEnrollment.deleteMany({ where: { classId: { in: classes } } });
    await prisma.schoolClass.deleteMany({ where: { id: { in: classes } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.subject.deleteMany({ where: { id: { in: [BigInt(math), BigInt(lit)] } } });
    await app.close();
  });

  it('ma trận phủ mọi route GET có tiền tố điểm trong ROUTES (route mới phải khai ở READ_URLS)', () => {
    const reads = Object.keys(ROUTES).filter((r) => r.startsWith('GET ') && SCORE_PREFIXES.some((p) => r.slice(4).startsWith(p)));
    expect(reads.filter((r) => !(r in READ_URLS))).toEqual([]);
    expect(Object.keys(READ_URLS).filter((r) => !(r in ROUTES))).toEqual([]);
  });

  it('giáo viên Toán A1 không đọc được điểm Văn A1 ở bất kỳ route nào', async () => {
    const teacher1 = await loginAs(t1.email);
    await assertNoLeak(teacher1, t1, targetOf(classA1, lit, s1.id), secretsOf(classA1, lit));
    // Nhưng vẫn xem đúng lớp–môn của mình, cả nháp.
    await resetReads(t1);
    const own = (await teacher1.get(`/scores/gradebook?classId=${classA1}&subjectId=${math}&semesterId=${sem1.id}`).expect(200)).body as GradebookDto;
    expect(own.view).toBe('TEACHER');
    expect(own.columns.map((c) => c.code).sort()).toEqual(secretsOf(classA1, math).sort());
  });

  it('chủ nhiệm A1 (dạy Văn) thấy Toán A1 chỉ phần đã công bố; không thấy gì của A2', async () => {
    const teacher2 = await loginAs(t2.email);
    await resetReads(t2);
    const g = (await teacher2.get(`/scores/gradebook?classId=${classA1}&subjectId=${math}&semesterId=${sem1.id}`).expect(200)).body as GradebookDto;
    expect(g).toMatchObject({ view: 'HOMEROOM', publishedOnly: true });
    expect(g.columns.map((c) => c.code)).toEqual([codes.get(`${classA1}:${math}`)!.pub.code]);
    const report = (await teacher2.get(`/scores/students/${s1.id}/report`).expect(200)).text;
    expect(report).toContain(codes.get(`${classA1}:${math}`)!.pub.code);
    expect(report).not.toContain(codes.get(`${classA1}:${math}`)!.draft.code);
    // Bảng nhập điểm môn khác: chủ nhiệm không mở được.
    await teacher2.get(`/scores/assessments/${codes.get(`${classA1}:${math}`)!.pub.id}/classes/${classA1}`).expect(403);
    await teacher2.get(`/scores/classes/${classA1}/summary?semesterId=${sem1.id}`).expect(200);
    await assertNoLeak(teacher2, t2, targetOf(classA2, lit, s2.id), secretsOf(classA2, lit));
    await assertNoLeak(teacher2, t2, targetOf(classA2, math, s2.id), [codes.get(`${classA2}:${math}`)!.pub.code, codes.get(`${classA2}:${math}`)!.draft.code]);
  });

  it('BGH thấy hết (cả nháp) nhưng không ghi được điểm; quản trị không đọc được gì', async () => {
    const principal = await loginAs(PRINCIPAL);
    const me = (await principal.get('/auth/me').expect(200)).body as { id: string };
    await resetReads(me);
    const g = (await principal.get(`/scores/gradebook?classId=${classA1}&subjectId=${lit}&semesterId=${sem1.id}`).expect(200)).body as GradebookDto;
    expect(g.view).toBe('PRINCIPAL');
    expect(g.columns.map((c) => c.code).sort()).toEqual(secretsOf(classA1, lit).sort());
    await principal
      .put(`/scores/assessments/${codes.get(`${classA1}:${lit}`)!.draft.id}/classes/${classA1}`)
      .send({ entries: [{ studentId: s1.id, value: '9' }] })
      .expect(403);

    const admin = await loginAs(ADMIN);
    const all = [...codes.values()].flatMap((c) => [c.pub.code, c.draft.code]);
    for (const [classId, subjectId, st] of [
      [classA1, math, s1],
      [classA2, lit, s2],
    ] as const) {
      await assertNoLeak(admin, null, targetOf(classId, subjectId, st.id), all);
    }
  });

  it('học sinh chỉ thấy điểm của mình đã công bố; không đọc được của bạn khác', async () => {
    const student1 = await loginAs(s1.email);
    await resetReads(s1);
    const mine = (await student1.get('/scores/me').expect(200)).body as StudentReportDto;
    const text = JSON.stringify(mine);
    expect(text).toContain(codes.get(`${classA1}:${math}`)!.pub.code);
    expect(text).toContain(codes.get(`${classA1}:${lit}`)!.pub.code);
    expect(text).not.toContain(codes.get(`${classA1}:${math}`)!.draft.code);
    await assertNoLeak(student1, s1, targetOf(classA2, lit, s2.id), secretsOf(classA2, lit));
    // Phiếu liên lạc: học sinh A2 không đọc được phiếu của bạn lớp A1 (chỉ có phiếu của chính mình).
    const student2 = await loginAs(s2.email);
    await resetReads(s2);
    const other = await student2.get(`/report-cards/me/${periodId}`).expect(404);
    expect(other.text).not.toContain(`HS S1Q${RUN}`);
    const own = await student1.get(`/report-cards/me/${periodId}`).expect(200);
    expect(own.text).toContain(`HS S1Q${RUN}`);
  });

  it('đổi giáo viên giữa năm: giáo viên cũ xem học kỳ I mình dạy, không thấy học kỳ II', async () => {
    const teacher4 = await loginAs(t4.email);
    const teacher5 = await loginAs(t5.email);
    await resetReads(t4, t5);
    await teacher4.get(`/scores/gradebook?classId=${classA2}&subjectId=${math}&semesterId=${sem1.id}`).expect(200);
    await teacher4.get(`/scores/gradebook?classId=${classA2}&subjectId=${math}&semesterId=${sem2.id}`).expect(403);
    await teacher5.get(`/scores/gradebook?classId=${classA2}&subjectId=${math}&semesterId=${sem2.id}`).expect(200);
    await teacher5.get(`/scores/gradebook?classId=${classA2}&subjectId=${math}&semesterId=${sem1.id}`).expect(403);
  });
});
