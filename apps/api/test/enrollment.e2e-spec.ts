// Bước 33 – trạng thái học sinh trong lớp (U2), chuyển lớp không lệch điểm (S1), kiểm buổi học khi đổi (K1).
// Mỗi nhóm test tái hiện đúng kịch bản trong docs/08-bao-cao-kiem-thu.md. Chạy trên CSDL test riêng (bước 32);
// dữ liệu do test tạo mang hậu tố RUN và được dọn khi xong.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  SCORE_STATS_NOTE,
  type AssessmentDto,
  type ClassStudentDto,
  type ClassSummaryDto,
  type GradebookDto,
  type MyAcademicDto,
  type ScoreProgressDto,
  type ScoreSheetDto,
  type ScoreStatsDto,
  type StudentEnrollmentHistoryDto,
  type StudentReportDto,
} from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { newLogin } from '../src/features/users/user-emails.js';
import { withHistoryPurge } from '../src/infrastructure/database/purge-history.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const ADMIN = 'admin@pvh.edu.vn';

const RUN = String(Date.now()).slice(-7);
const tag = (s: string) => `${s}${RUN}`;
const startedAt = new Date();
// Ngày hôm nay theo giờ Việt Nam (YYYY-MM-DD).
const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string; code: string };
type Cls = { id: string; name: string };

describe('Học sinh trong lớp, chuyển lớp, buổi học (bước 33, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let principal: Agent;
  let admin: Agent;
  let teacherP: Agent; // dạy môn A lớp P
  let teacherQ: Agent; // dạy môn A lớp Q, chủ nhiệm lớp Q
  let principalId: string;
  let sem1: { id: string; start: string };
  let subjectA: string;
  let clsP: Cls; // khối 11
  let clsQ: Cls; // khối 11
  let clsR: Cls; // khối 12
  let tP: Person;
  let tQ: Person;
  let p1: Person;
  let p2: Person;
  let p3: Person; // sẽ nghỉ học
  let mover: Person; // chuyển P → Q, có 3 điểm thường xuyên ở P
  let mover2: Person; // chuyển P → Q, đã có điểm giữa kỳ ở P
  let q1: Person;
  const userIds: bigint[] = [];
  let tx: AssessmentDto[] = [];
  let txQ: AssessmentDto;
  let gk: AssessmentDto;

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string, classId?: string): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e33.${code.toLowerCase()}@pvh.edu.vn`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: role === 'TEACHER' ? `GV ${code}` : `Học Sinh ${code}`,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER'
          ? { teacherProfile: { create: { teacherCode: code } } }
          : {
              studentProfile: { create: { studentCode: code } },
              enrollments: { create: { classId: BigInt(classId!) } },
            }),
      },
    });
    userIds.push(user.id);
    return { id: user.id.toString(), email, code };
  }

  const sheetPath = (a: AssessmentDto, cls: Cls) => `/scores/assessments/${a.id}/classes/${cls.id}`;
  const sheet = async (agent: Agent, a: AssessmentDto, cls: Cls) => (await agent.get(sheetPath(a, cls)).expect(200)).body as ScoreSheetDto;
  const rowOf = (s: ScoreSheetDto, p: Person) => s.rows.find((r) => r.studentId === p.id);
  const gradebook = async (agent: Agent, cls: Cls) =>
    (await agent.get(`/scores/gradebook?classId=${cls.id}&subjectId=${subjectA}&semesterId=${sem1.id}`).expect(200)).body as GradebookDto;
  const students = async (cls: Cls, status?: string) =>
    (await principal.get(`/academic/classes/${cls.id}/students${status ? `?status=${status}` : ''}`).expect(200)).body as ClassStudentDto[];
  const leave = (p: Person, body: Record<string, unknown>) => principal.post(`/academic/students/${p.id}/leave`).send(body);
  const subjectAverage = (report: StudentReportDto) =>
    report.semesters.find((s) => s.semesterId === sem1.id)!.subjects.find((s) => s.subjectId === subjectA)!.average;
  const statGroup = (stats: ScoreStatsDto, key: string) => [...stats.byClassSubject, ...stats.bySubject, ...stats.byClass, ...stats.byGrade].find((g) => g.key === key);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    principal = await loginAs(PRINCIPAL);
    admin = await loginAs(ADMIN);
    principalId = (await principal.get('/auth/me').expect(200)).body.id;

    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    sem1 = { id: year.semesters[0]!.id.toString(), start: year.semesters[0]!.startDate.toISOString().slice(0, 10) };

    subjectA = (await admin.post('/academic/subjects').send({ code: tag('CL'), name: `Môn chuyển lớp ${RUN}` }).expect(201)).body.id;
    clsP = (await admin.post('/academic/classes').send({ name: tag('11CP'), gradeLevel: 11 }).expect(201)).body;
    clsQ = (await admin.post('/academic/classes').send({ name: tag('11CQ'), gradeLevel: 11 }).expect(201)).body;
    clsR = (await admin.post('/academic/classes').send({ name: tag('12CR'), gradeLevel: 12 }).expect(201)).body;

    tP = await makeUser('TEACHER', tag('E33P'));
    tQ = await makeUser('TEACHER', tag('E33Q'));
    p1 = await makeUser('STUDENT', tag('CP1H'), clsP.id);
    p2 = await makeUser('STUDENT', tag('CP2H'), clsP.id);
    p3 = await makeUser('STUDENT', tag('CP3H'), clsP.id);
    mover = await makeUser('STUDENT', tag('CP4H'), clsP.id);
    mover2 = await makeUser('STUDENT', tag('CP5H'), clsP.id);
    q1 = await makeUser('STUDENT', tag('CQ1H'), clsQ.id);
    await prisma.schoolClass.update({ where: { id: BigInt(clsQ.id) }, data: { homeroomTeacherId: BigInt(tQ.id) } });
    for (const [cls, t] of [
      [clsP, tP],
      [clsQ, tQ],
    ] as const) {
      await prisma.teachingAssignment.create({
        data: { classId: BigInt(cls.id), subjectId: BigInt(subjectA), teacherId: BigInt(t.id), periodsPerWeek: 2 },
      });
    }
    teacherP = await loginAs(tP.email);
    teacherQ = await loginAs(tQ.email);
    const limits = app.get(RateLimitService);
    for (const id of [tP.id, tQ.id, principalId]) {
      for (const name of ['score-write', 'score-read', 'announcement-send']) await limits.reset(name, id);
    }

    const createTx = (agent: Agent, cls: Cls) =>
      agent.post('/scores/assessments').send({ type: 'THUONG_XUYEN', semesterId: sem1.id, subjectId: subjectA, classId: cls.id, testDate: sem1.start });
    tx = [];
    for (let i = 0; i < 3; i++) tx.push((await createTx(teacherP, clsP).expect(201)).body);
    txQ = (await createTx(teacherQ, clsQ).expect(201)).body;
    gk = (
      await principal
        .post('/scores/assessments')
        .send({ type: 'GIUA_KY', semesterId: sem1.id, subjectId: subjectA, gradeLevel: 11, classIds: [clsP.id, clsQ.id], testDate: sem1.start, code: tag('GKCL-') })
        .expect(201)
    ).body;

    // Điểm ở lớp P: em chuyển lớp có đủ 3 điểm thường xuyên; mover2 có điểm giữa kỳ ở P.
    const values: [Person, number[]][] = [
      [p1, [6, 7, 8]],
      [p2, [5, 5, 6]],
      [p3, [4, 6, 5]],
      [mover, [8, 7, 9]],
      [mover2, [7, 7, 7]],
    ];
    for (let i = 0; i < 3; i++) {
      await teacherP
        .put(sheetPath(tx[i]!, clsP))
        .send({ entries: values.map(([p, v]) => ({ studentId: p.id, value: v[i] })) })
        .expect(200);
      await teacherP.post(`${sheetPath(tx[i]!, clsP)}/publish`).expect(200);
    }
    await teacherP.put(sheetPath(gk, clsP)).send({ entries: [{ studentId: mover2.id, value: 6 }] }).expect(200);
    await teacherQ.put(sheetPath(txQ, clsQ)).send({ entries: [{ studentId: q1.id, value: 6 }] }).expect(200);
    await teacherQ.post(`${sheetPath(txQ, clsQ)}/publish`).expect(200);
  });

  afterAll(async () => {
    const classes = [clsP, clsQ, clsR].map((c) => BigInt(c.id));
    const aIds = (await prisma.assessment.findMany({ where: { subjectId: BigInt(subjectA) }, select: { id: true } })).map((a) => a.id);
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.scoreHistory.deleteMany({ where: { assessmentId: { in: aIds } } }),
    ]);
    await prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.assessment.deleteMany({ where: { id: { in: aIds } } });
    await prisma.timetable.deleteMany({ where: { name: { endsWith: RUN } } });
    await withHistoryPurge(prisma, (tx) => tx.announcement.deleteMany({ where: { title: { endsWith: RUN } } }));
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          { targetType: 'assessment', targetId: { in: aIds } },
          { targetType: 'user', targetId: { in: userIds } },
          { targetType: 'class', targetId: { in: classes } },
          { userId: BigInt(principalId), action: { startsWith: 'academic.' }, createdAt: { gte: startedAt } },
        ],
      },
    });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.classTransfer.deleteMany({ where: { OR: [{ fromClassId: { in: classes } }, { toClassId: { in: classes } }] } });
    await prisma.teachingAssignment.deleteMany({ where: { classId: { in: classes } } });
    await prisma.classEnrollment.deleteMany({ where: { classId: { in: classes } } });
    await prisma.schoolClass.updateMany({ where: { id: { in: classes } }, data: { homeroomTeacherId: null } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.schoolClass.deleteMany({ where: { id: { in: classes } } });
    await prisma.subject.deleteMany({ where: { id: BigInt(subjectA) } });
    await app.close();
  });

  // ───────────── U2: học sinh nghỉ học vẫn được tính ─────────────

  describe('U2 – học sinh nghỉ học, chuyển trường', () => {
    it('chỉ người có academic:manage cho nghỉ học; dữ liệu nhập được kiểm tra', async () => {
      await teacherP.post(`/academic/students/${p3.id}/leave`).send({ status: 'DROPPED', leftAt: today, note: 'Nghỉ' }).expect(403);
      await teacherP.post(`/academic/students/${p3.id}/return`).send({}).expect(403);
      await leave(p3, { status: 'DROPPED', leftAt: today }).expect(400); // thiếu lý do
      await leave(p3, { status: 'DROPPED', leftAt: '13/11/2026', note: 'Nghỉ' }).expect(400);
      await leave(p3, { status: 'GRADUATED', leftAt: today, note: 'Nghỉ' }).expect(400); // ra trường do bước chuyển năm học
      await leave({ ...p3, id: '999999999' }, { status: 'DROPPED', leftAt: today, note: 'Nghỉ' }).expect(404);
      await principal.post(`/academic/students/${p3.id}/return`).send({}).expect(409); // đang học thì không "học lại"
    });

    it('học sinh nghỉ học không còn trong bảng nhập, tiến độ, danh sách lớp, đối tượng thông báo; điểm cũ vẫn giữ và hiện rõ trạng thái', async () => {
      expect((await sheet(teacherP, tx[0]!, clsP)).counts.students).toBe(5);

      const res = (await leave(p3, { status: 'DROPPED', leftAt: today, note: 'Gia đình chuyển vào Nam' }).expect(200)).body as StudentEnrollmentHistoryDto;
      expect(res).toMatchObject({ enrollmentStatus: 'DROPPED', leftAt: today, enrollmentNote: 'Gia đình chuyển vào Nam' });
      await leave(p3, { status: 'DROPPED', leftAt: today, note: 'Lần hai' }).expect(409);

      // Bảng nhập đợt đã có điểm: em vẫn hiện (mờ), điểm còn nguyên, nhưng không tính vào sĩ số.
      const s1 = await sheet(teacherP, tx[0]!, clsP);
      expect(s1.counts.students).toBe(4);
      expect(rowOf(s1, p3)).toMatchObject({ value: '4', mark: { leftStatus: 'DROPPED', leftAt: today, movedToClassName: null } });
      expect(rowOf(s1, p1)!.mark).toBeNull();

      // Đợt mới (em chưa có điểm): không còn trong bảng nhập, không lưu được điểm cho em.
      const fresh = (
        await teacherP.post('/scores/assessments').send({ type: 'THUONG_XUYEN', semesterId: sem1.id, subjectId: subjectA, classId: clsP.id, testDate: sem1.start }).expect(201)
      ).body as AssessmentDto;
      const s4 = await sheet(teacherP, fresh, clsP);
      expect(rowOf(s4, p3)).toBeUndefined();
      expect(s4.counts).toMatchObject({ students: 4, missing: 4 });
      await teacherP.put(sheetPath(fresh, clsP)).send({ entries: [{ studentId: p3.id, value: 5 }] }).expect(400);

      // Tiến độ của BGH: lớp không mãi "thiếu điểm" vì em đã nghỉ.
      const progress = (await principal.get(`/scores/progress?semesterId=${sem1.id}&subjectId=${subjectA}`).expect(200)).body as ScoreProgressDto;
      const progressRow = progress.assessments.find((a) => a.id === tx[0]!.id)!.classes.find((c) => c.classId === clsP.id)!;
      expect(progressRow).toMatchObject({ students: 4, entered: 4 });

      // Danh sách lớp: mặc định chỉ học sinh đang học; lọc "đã nghỉ" và "tất cả".
      expect((await students(clsP)).map((s) => s.userId)).not.toContain(p3.id);
      const left = await students(clsP, 'left');
      expect(left).toEqual([expect.objectContaining({ userId: p3.id, enrollmentStatus: 'DROPPED', leftAt: today })]);
      expect(await students(clsP, 'all')).toHaveLength(5);
      await principal.get(`/academic/classes/${clsP.id}/students?status=abc`).expect(400);
      // Sĩ số lớp chỉ đếm học sinh đang học.
      const classes = (await principal.get('/academic/classes').expect(200)).body as { id: string; studentCount: number }[];
      expect(classes.find((c) => c.id === clsP.id)!.studentCount).toBe(4);

      // Sổ điểm vẫn hiện em (mờ, nhãn đã nghỉ), điểm không bị xoá.
      const g = await gradebook(principal, clsP);
      const row = g.rows.find((r) => r.studentId === p3.id)!;
      expect(row.mark).toMatchObject({ leftStatus: 'DROPPED', leftAt: today });
      expect(row.cells.slice(0, 3).map((c) => c.value)).toEqual(['4', '6', '5']);

      // Bảng tổng hợp lớp cũng giữ dòng của em, có nhãn.
      const summary = (await principal.get(`/scores/classes/${clsP.id}/summary?semesterId=${sem1.id}`).expect(200)).body as ClassSummaryDto;
      expect(summary.rows.find((r) => r.studentId === p3.id)!.mark).toMatchObject({ leftStatus: 'DROPPED' });

      // Học sinh đã nghỉ không còn là đối tượng thông báo của lớp; cổng học sinh biết trạng thái để chỉ còn Hồ sơ, Điểm.
      await teacherP.post('/announcements').send({ title: tag('Lớp CP '), content: '<p>Thông báo lớp</p>', audience: 'CLASS', classId: clsP.id }).expect(201);
      const inboxTitles = async (p: Person) =>
        ((await (await loginAs(p.email)).get('/announcements/inbox').expect(200)).body as { items: { title: string }[] }).items.map((i) => i.title);
      expect(await inboxTitles(p1)).toContain(tag('Lớp CP '));
      expect(await inboxTitles(p3)).not.toContain(tag('Lớp CP '));
      const me = (await (await loginAs(p3.email)).get('/academic/me').expect(200)).body as MyAcademicDto;
      expect(me).toMatchObject({ enrollmentStatus: 'DROPPED', leftAt: today });
      // Điểm của em vẫn xem được.
      const report = (await (await loginAs(p3.email)).get('/scores/me').expect(200)).body as StudentReportDto;
      expect(subjectAverage(report)).not.toBeNull();

      // Audit chỉ ghi mã học sinh và lớp.
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'academic.student.leave', targetId: BigInt(p3.id) } });
      expect(Object.keys((log.payload as { params: Record<string, unknown> }).params).sort()).toEqual(['class', 'studentCode']);

      // Học lại: về lại sĩ số.
      const back = (await principal.post(`/academic/students/${p3.id}/return`).send({}).expect(200)).body as StudentEnrollmentHistoryDto;
      expect(back).toMatchObject({ enrollmentStatus: 'STUDYING', leftAt: null });
      expect((await sheet(teacherP, fresh, clsP)).counts.students).toBe(5);
      await teacherP.delete(`/scores/assessments/${fresh.id}`).expect(204);
    });

    it('khoá tài khoản ngay khi cho chuyển trường (tuỳ chọn); học lại không tự mở khoá', async () => {
      await leave(p2, { status: 'TRANSFERRED_OUT', leftAt: today, note: 'Chuyển trường THPT khác', lockAccount: true }).expect(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: BigInt(p2.id) } })).status).toBe('LOCKED');
      await request(app.getHttpServer()).post('/auth/login').send({ identifier: p2.email, password: PASSWORD }).expect(401);
      await principal.post(`/academic/students/${p2.id}/return`).send({}).expect(200);
      expect((await prisma.user.findUniqueOrThrow({ where: { id: BigInt(p2.id) } })).status).toBe('LOCKED');
      await prisma.user.update({ where: { id: BigInt(p2.id) }, data: { status: 'ACTIVE' } });
    });

    it('thống kê kỳ không tính học sinh đã nghỉ trước khi kết thúc học kỳ; trang thống kê ghi rõ quy ước', async () => {
      await leave(p3, { status: 'DROPPED', leftAt: today, note: 'Nghỉ học' }).expect(200);
      const stats = (await principal.get(`/scores/stats?semesterId=${sem1.id}&subjectId=${subjectA}`).expect(200)).body as ScoreStatsDto;
      expect(stats.note).toBe(SCORE_STATS_NOTE);
      // P còn p1, p2, mover, mover2 có điểm đã công bố (p3 đã nghỉ).
      expect(statGroup(stats, `cs:${clsP.id}:${subjectA}`)!.averaged).toBe(4);
      await principal.post(`/academic/students/${p3.id}/return`).send({}).expect(200);
    });
  });

  // ───────────── S1: chuyển lớp giữa kỳ ─────────────

  describe('S1 – chuyển lớp giữa kỳ không lệch điểm', () => {
    it('chuyển P → Q ghi class_transfers; sổ điểm lớp Q đủ 3 cột của lớp cũ, ĐTB khớp trang của học sinh', async () => {
      await principal.post(`/academic/students/${mover.id}/transfer`).send({ classId: clsQ.id, reason: 'Đổi tổ hợp môn' }).expect(204);
      await principal.post(`/academic/students/${mover2.id}/transfer`).send({ classId: clsQ.id }).expect(204);
      const transfers = await prisma.classTransfer.findMany({ where: { studentId: BigInt(mover.id) } });
      expect(transfers).toEqual([expect.objectContaining({ fromClassId: BigInt(clsP.id), toClassId: BigInt(clsQ.id), reason: 'Đổi tổ hợp môn' })]);

      const g = await gradebook(principal, clsQ);
      const fromP = g.columns.filter((c) => tx.some((a) => a.id === c.assessmentId));
      expect(fromP).toHaveLength(3);
      expect(fromP.every((c) => c.fromClassName === clsP.name)).toBe(true);
      expect(g.columns.find((c) => c.assessmentId === txQ.id)!.fromClassName).toBeNull();
      const row = g.rows.find((r) => r.studentId === mover.id)!;
      expect(row.mark).toBeNull();
      expect(tx.map((a) => row.cells[g.columns.findIndex((c) => c.assessmentId === a.id)]!.value)).toEqual(['8', '7', '9']);

      // Cùng một ĐTB ở sổ điểm lớp mới, trang điểm của học sinh, trang kết quả do BGH xem.
      const mine = (await (await loginAs(mover.email)).get('/scores/me').expect(200)).body as StudentReportDto;
      const byPrincipal = (await principal.get(`/scores/students/${mover.id}/report`).expect(200)).body as StudentReportDto;
      expect(subjectAverage(mine)).toEqual(row.average);
      expect(subjectAverage(byPrincipal)).toEqual(row.average);
      const summary = (await principal.get(`/scores/classes/${clsQ.id}/summary?semesterId=${sem1.id}`).expect(200)).body as ClassSummaryDto;
      const col = summary.subjects.findIndex((s) => s.id === subjectA);
      expect(summary.rows.find((r) => r.studentId === mover.id)!.averages[col]).toEqual(row.average);

      // Sổ điểm lớp cũ vẫn hiện em, nhãn "đã chuyển sang Q".
      const old = await gradebook(teacherP, clsP);
      expect(old.rows.find((r) => r.studentId === mover.id)!.mark).toMatchObject({ movedToClassName: clsQ.name, leftStatus: null });
    });

    it('giáo viên lớp cũ vẫn sửa được điểm cũ trong hạn; giáo viên lớp mới chỉ xem', async () => {
      const s = await sheet(teacherP, tx[0]!, clsP);
      expect(rowOf(s, mover)).toMatchObject({ value: '8', editable: true, mark: { movedToClassName: clsQ.name } });
      expect(s.counts.students).toBe(3); // p1, p2, p3
      await teacherP.put(sheetPath(tx[0]!, clsP)).send({ entries: [{ studentId: mover.id, value: '8,5' }] }).expect(200);
      expect(Number((await prisma.score.findFirstOrThrow({ where: { assessmentId: BigInt(tx[0]!.id), studentId: BigInt(mover.id) } })).value)).toBe(8.5);

      // Giáo viên lớp mới: không sửa được đợt của lớp cũ, nhưng thấy điểm trong sổ điểm lớp mình.
      await teacherQ.put(sheetPath(tx[0]!, clsP)).send({ entries: [{ studentId: mover.id, value: 9 }] }).expect(403);
      await teacherQ.get(sheetPath(tx[0]!, clsQ)).expect(403);
      const g = await gradebook(teacherQ, clsQ);
      expect(g.view).toBe('TEACHER');
      expect(g.rows.find((r) => r.studentId === mover.id)!.cells[g.columns.findIndex((c) => c.assessmentId === tx[0]!.id)]!.value).toBe('8.5');
    });

    it('đợt chung của khối: chưa có điểm thì nhập ở lớp mới; đã có điểm thì giữ, hiện nhãn lớp đã nhập', async () => {
      const sq = await sheet(teacherQ, gk, clsQ);
      expect(rowOf(sq, mover)).toMatchObject({ value: null, editable: true, enteredInClassName: null, mark: null });
      expect(rowOf(sq, mover2)).toMatchObject({ value: '6', editable: false, enteredInClassName: clsP.name, mark: null });
      expect(sq.counts).toMatchObject({ students: 3, graded: 1, missing: 2 }); // q1, mover, mover2
      await teacherQ.put(sheetPath(gk, clsQ)).send({ entries: [{ studentId: mover.id, value: 7 }] }).expect(200);
      await teacherQ.put(sheetPath(gk, clsQ)).send({ entries: [{ studentId: mover2.id, value: 9 }] }).expect(400);
      expect((await prisma.score.findFirstOrThrow({ where: { assessmentId: BigInt(gk.id), studentId: BigInt(mover.id) } })).classId).toBe(BigInt(clsQ.id));

      const sp = await sheet(teacherP, gk, clsP);
      expect(rowOf(sp, mover)).toBeUndefined();
      expect(rowOf(sp, mover2)).toMatchObject({ value: '6', editable: true, mark: { movedToClassName: clsQ.name } });
    });

    it('thống kê đếm mỗi học sinh một lần, theo lớp hiện tại', async () => {
      await teacherQ.put(sheetPath(gk, clsQ)).send({ entries: [{ studentId: q1.id, value: 5 }] }).expect(200);
      for (const cls of [clsP, clsQ]) await principal.post(`${sheetPath(gk, cls)}/publish`).expect(200);
      const stats = (await principal.get(`/scores/stats?semesterId=${sem1.id}&subjectId=${subjectA}&gradeLevel=11`).expect(200)).body as ScoreStatsDto;
      // Khối 11: p1, p2, p3, mover, mover2, q1 = 6 học sinh, mỗi em một lần.
      expect(statGroup(stats, 'g:11')!.averaged).toBe(6);
      expect(statGroup(stats, `cs:${clsP.id}:${subjectA}`)!.averaged).toBe(3);
      expect(statGroup(stats, `cs:${clsQ.id}:${subjectA}`)!.averaged).toBe(3);
    });

    it('lịch sử chuyển lớp: BGH và chủ nhiệm lớp hiện tại xem được; chuyển khác khối phải xác nhận; học sinh đã nghỉ không chuyển lớp', async () => {
      const blocked = await principal.post(`/academic/students/${mover.id}/transfer`).send({ classId: clsR.id }).expect(409);
      expect(blocked.body.message).toContain('khối');
      expect((await prisma.classEnrollment.findFirstOrThrow({ where: { studentId: BigInt(mover.id) } })).classId).toBe(BigInt(clsQ.id));

      const history = (await teacherQ.get(`/academic/students/${mover.id}/transfers`).expect(200)).body as StudentEnrollmentHistoryDto;
      expect(history).toMatchObject({ className: clsQ.name, enrollmentStatus: 'STUDYING' });
      expect(history.transfers).toEqual([expect.objectContaining({ fromClassName: clsP.name, toClassName: clsQ.name, reason: 'Đổi tổ hợp môn' })]);
      await teacherP.get(`/academic/students/${mover.id}/transfers`).expect(403);
      expect((await students(clsQ)).find((s) => s.userId === mover.id)!.transfers).toBe(1);

      await principal.post(`/academic/students/${mover.id}/transfer`).send({ classId: clsR.id, confirmCrossGrade: true, effectiveDate: today }).expect(204);
      const after = (await principal.get(`/academic/students/${mover.id}/transfers`).expect(200)).body as StudentEnrollmentHistoryDto;
      expect(after.transfers.map((t) => t.toClassName)).toEqual([clsR.name, clsQ.name]);
      const log = await prisma.auditLog.findFirstOrThrow({ where: { action: 'academic.student.transfer', targetId: BigInt(mover.id) }, orderBy: { id: 'desc' } });
      expect((log.payload as { params: Record<string, unknown> }).params).toMatchObject({ fromClass: clsQ.name, toClass: clsR.name, crossGrade: true });

      await leave(p1, { status: 'DROPPED', leftAt: today, note: 'Nghỉ học' }).expect(200);
      await principal.post(`/academic/students/${p1.id}/transfer`).send({ classId: clsQ.id }).expect(409);
      await principal.post(`/academic/students/${p1.id}/return`).send({}).expect(200);
    });
  });

  // ───────────── K1: đổi buổi học ─────────────

  describe('K1 – đổi buổi học kiểm thời khoá biểu', () => {
    it('đổi sang "chỉ sáng" khi còn tiết chiều thì bị chặn (cả đổi hàng loạt); gỡ tiết rồi đổi được', async () => {
      const assignment = await prisma.teachingAssignment.findFirstOrThrow({ where: { classId: BigInt(clsP.id) } });
      const draft = await prisma.timetable.create({ data: { semesterId: BigInt(sem1.id), name: tag('TKB nháp '), createdBy: BigInt(principalId) } });
      const archived = await prisma.timetable.create({ data: { semesterId: BigInt(sem1.id), name: tag('TKB cũ '), status: 'ARCHIVED', effectiveDate: new Date(`${sem1.start}T00:00:00Z`), publishedAt: new Date(), publishedBy: BigInt(principalId), createdBy: BigInt(principalId) } });
      const slotData = { classId: BigInt(clsP.id), subjectId: assignment.subjectId };
      // Tiết 6, 7 là buổi chiều trong khung mặc định; bản đã lưu trữ không tính.
      await Promise.all([
        prisma.timetableSlot.create({ data: { ...slotData, timetableId: draft.id, day: 1, period: 6 } }),
        prisma.timetableSlot.create({ data: { ...slotData, timetableId: draft.id, day: 2, period: 7 } }),
        prisma.timetableSlot.create({ data: { ...slotData, timetableId: draft.id, day: 3, period: 1 } }),
        prisma.timetableSlot.create({ data: { ...slotData, timetableId: archived.id, day: 1, period: 8 } }),
      ]);

      const one = await principal.patch(`/academic/classes/${clsP.id}`).send({ sessions: 'MORNING' }).expect(409);
      expect(one.body.message).toContain(`Lớp ${clsP.name} còn 2 tiết buổi chiều trong "${tag('TKB nháp ')}"`);
      expect(one.body.message).not.toContain(tag('TKB cũ '));
      // Bỏ buổi sáng thì vướng tiết 1.
      await principal.patch(`/academic/classes/${clsP.id}`).send({ sessions: 'AFTERNOON' }).expect(409);
      // Sửa thông tin khác của lớp (không đổi buổi) vẫn được.
      await principal.patch(`/academic/classes/${clsP.id}`).send({ subjectCombo: 'KHTN' }).expect(200);

      // Đổi hàng loạt: một lớp vướng thì không lớp nào bị đổi.
      const bulk = await principal.patch('/academic/classes/sessions').send({ classIds: [clsP.id, clsQ.id], sessions: 'MORNING' }).expect(409);
      expect(bulk.body.message).toContain(clsP.name);
      const sessionsOf = async (cls: Cls) => (await prisma.schoolClass.findUniqueOrThrow({ where: { id: BigInt(cls.id) } })).sessions;
      expect(await sessionsOf(clsQ)).toBe('BOTH');
      expect(await sessionsOf(clsP)).toBe('BOTH');

      await prisma.timetableSlot.deleteMany({ where: { timetableId: draft.id, period: { in: [6, 7] } } });
      await principal.patch(`/academic/classes/${clsP.id}`).send({ sessions: 'MORNING' }).expect(200);
      expect((await principal.patch('/academic/classes/sessions').send({ classIds: [clsP.id, clsQ.id], sessions: 'MORNING' }).expect(200)).body.updated).toBe(2);
      expect(await sessionsOf(clsQ)).toBe('MORNING');
      await prisma.schoolClass.updateMany({ where: { id: { in: [BigInt(clsP.id), BigInt(clsQ.id)] } }, data: { sessions: 'BOTH' } });
    });
  });
});
