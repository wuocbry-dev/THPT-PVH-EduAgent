// Bước 36 (S4) – huỷ đợt thi tạo nhầm: không tính ĐTB, tiến độ; vẫn tra cứu trong sổ điểm; không nhận điểm; quyền huỷ (đã công bố
// chỉ BGH, có lý do); thông báo học sinh; tổng kết đã chốt tự tính lại (nguồn CANCEL) và xem trước tác động; khôi phục.
// Dùng năm học của seed; dữ liệu tạo mang hậu tố RUN và được dọn khi xong.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DEFAULT_RANKING_RULES,
  DEFAULT_SCORE_FORMULA,
  type AssessmentCancelPreviewDto,
  type AssessmentDto,
  type GradebookDto,
  type ScoreProgressDto,
  type StudentReportDto,
} from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { newLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const RUN = String(Date.now()).slice(-6);
const startedAt = new Date();

type Agent = ReturnType<typeof request.agent>;

describe('Huỷ đợt thi nhầm (bước 36, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let principal: Agent;
  let teacher: Agent;
  let principalId: bigint;
  let yearId: bigint;
  let sem1: { id: bigint; startDate: Date };
  let classId: bigint;
  let subjectId: bigint;
  let teacherId: bigint;
  let studentId: bigint;
  let keep: bigint; // đợt đúng (10 điểm)
  let wrong: bigint; // đợt nhầm đã công bố (2 điểm)
  const userIds: bigint[] = [];

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string): Promise<bigint> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const user = await prisma.user.create({
      data: {
        emails: newLogin(`e36c.${code.toLowerCase()}@pvh.edu.vn`),
        fullName: `${role} ${code}`,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER' ? { teacherProfile: { create: { teacherCode: code } } } : { studentProfile: { create: { studentCode: code } } }),
      },
    });
    userIds.push(user.id);
    return user.id;
  }

  async function publishedAssessment(code: string, value: number): Promise<bigint> {
    const a = await prisma.assessment.create({
      data: {
        code: `HUY-${code}-${RUN}`,
        type: 'THUONG_XUYEN',
        semesterId: sem1.id,
        subjectId,
        testDate: sem1.startDate,
        createdBy: teacherId,
        classes: { create: { classId, publishedAt: new Date(), publishedBy: teacherId } },
      },
    });
    await prisma.score.create({ data: { assessmentId: a.id, studentId, classId, value, enteredBy: teacherId } });
    return a.id;
  }

  const average = async () => {
    const report = (await principal.get(`/scores/students/${studentId}/report`).expect(200)).body as StudentReportDto;
    const sem = report.semesters.find((s) => s.semesterId === sem1.id.toString())!;
    return sem.subjects.find((s) => s.subjectId === subjectId.toString())!.average?.value ?? null;
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    principal = await loginAs(PRINCIPAL);
    principalId = BigInt((await principal.get('/auth/me').expect(200)).body.id);
    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    yearId = year.id;
    sem1 = year.semesters[0]!;
    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: 10 } });
    classId = (await prisma.schoolClass.create({ data: { section: `H${RUN}`, gradeId: grade.id, schoolYearId: yearId } })).id;
    subjectId = (await prisma.subject.create({ data: { code: `H${RUN}`, name: `Môn huỷ đợt ${RUN}` } })).id;
    teacherId = await makeUser('TEACHER', `GVH${RUN}`);
    studentId = await makeUser('STUDENT', `HSH${RUN}`);
    await prisma.classEnrollment.create({ data: { studentId, classId } });
    await prisma.teachingAssignment.create({ data: { classId, subjectId, teacherId, periodsPerWeek: 2 } });
    teacher = await loginAs(`e36c.gvh${RUN}@pvh.edu.vn`);
    keep = await publishedAssessment('DUNG', 10);
    wrong = await publishedAssessment('NHAM', 2);
  });

  afterAll(async () => {
    const aIds = (await prisma.assessment.findMany({ where: { subjectId }, select: { id: true } })).map((a) => a.id);
    const termIds = (await prisma.termResult.findMany({ where: { classId }, select: { id: true } })).map((t) => t.id);
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.scoreHistory.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.termResultHistory.deleteMany({ where: { termResultId: { in: termIds } } }),
    ]);
    await prisma.termResult.deleteMany({ where: { id: { in: termIds } } });
    await prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.assessment.deleteMany({ where: { id: { in: aIds } } });
    await prisma.teachingAssignment.deleteMany({ where: { classId } });
    await prisma.classEnrollment.deleteMany({ where: { classId } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { action: { in: ['assessment.cancel', 'assessment.restore'] }, createdAt: { gte: startedAt } }] } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.schoolClass.deleteMany({ where: { id: classId } });
    await prisma.subject.deleteMany({ where: { id: subjectId } });
    await app.close();
  });

  it('giáo viên huỷ được đợt thường xuyên của mình chưa công bố; đợt đã huỷ không nhận điểm', async () => {
    const created = (await teacher
      .post('/scores/assessments')
      .send({ type: 'THUONG_XUYEN', semesterId: sem1.id.toString(), subjectId: subjectId.toString(), classId: classId.toString(), testDate: sem1.startDate.toISOString().slice(0, 10) })
      .expect(201)).body as AssessmentDto;
    const done = (await teacher.post(`/scores/assessments/${created.id}/cancel`).send({}).expect(200)).body as AssessmentDto;
    expect(done).toMatchObject({ status: 'CANCELLED', cancelReason: 'Không ghi lý do' });
    const save = await teacher.put(`/scores/assessments/${created.id}/classes/${classId}`).send({ entries: [{ studentId: studentId.toString(), value: '7' }] }).expect(409);
    expect(save.body.message).toMatch(/đã bị huỷ/);
    await teacher.post(`/scores/assessments/${created.id}/cancel`).send({}).expect(409);
  });

  it('đợt đã công bố: giáo viên không huỷ được, BGH huỷ phải có lý do', async () => {
    await teacher.post(`/scores/assessments/${wrong}/cancel`).send({ reason: 'Tạo nhầm' }).expect(403);
    await principal.post(`/scores/assessments/${wrong}/cancel`).send({}).expect(400);
    await (await loginAs(`HSH${RUN}`)).post(`/scores/assessments/${wrong}/cancel`).send({ reason: 'x' }).expect(403);
  });

  it('huỷ đợt có điểm: ĐTB đổi, tiến độ bỏ đợt, sổ điểm vẫn hiện (đã huỷ), học sinh được báo; tổng kết đã chốt tự tính lại; khôi phục được', async () => {
    expect(await average()).toBe(6); // (10 + 2) / 2
    // Bản tổng kết học kỳ đã chốt và công bố (dựng tay): xếp loại Tốt.
    const snap = await prisma.termResult.create({
      data: {
        schoolYearId: yearId,
        semesterId: sem1.id,
        studentId,
        classId,
        learning: 'TOT',
        conduct: 'TOT',
        absences: 0,
        data: { studentCode: `HSH${RUN}`, fullName: 'HS', className: `10H${RUN}`, subjects: [], learningReasons: [], conductComment: null, absences: { excused: 0, unexcused: 0 }, outcomeReasons: [], relearning: null, retest: null },
        rules: JSON.parse(JSON.stringify({ ranking: DEFAULT_RANKING_RULES, formula: DEFAULT_SCORE_FORMULA })) as object,
        finalizedBy: principalId,
        publishedAt: new Date(),
      },
    });

    const preview = (await principal.get(`/scores/assessments/${wrong}/cancel-preview`).expect(200)).body as AssessmentCancelPreviewDto;
    expect(preview).toMatchObject({ published: true, studentsWithScores: 1, finalizedStudents: 1 });
    expect(preview.changedResults).toBe(1);
    expect(preview.publishedResults).toBe(1);

    const done = (await principal.post(`/scores/assessments/${wrong}/cancel`).send({ reason: 'Nhập nhầm đợt của lớp khác' }).expect(200)).body as AssessmentDto;
    expect(done).toMatchObject({ status: 'CANCELLED', cancelReason: 'Nhập nhầm đợt của lớp khác' });
    expect(await average()).toBe(10);

    const progress = (await principal.get(`/scores/progress?semesterId=${sem1.id}`).expect(200)).body as ScoreProgressDto;
    expect(progress.assessments.some((a) => a.id === wrong.toString())).toBe(false);
    expect(progress.assessments.some((a) => a.id === keep.toString())).toBe(true);

    const gb = (await principal.get(`/scores/gradebook?classId=${classId}&subjectId=${subjectId}&semesterId=${sem1.id}`).expect(200)).body as GradebookDto;
    const col = gb.columns.findIndex((c) => c.assessmentId === wrong.toString());
    expect(gb.columns[col]).toMatchObject({ cancelled: true, cancelReason: 'Nhập nhầm đợt của lớp khác' });
    expect(gb.rows[0]!.cells[col]!.value).toBe('2'); // vẫn tra cứu được
    expect(gb.rows[0]!.average?.value).toBe(10);

    const notes = await prisma.notification.findMany({ where: { userId: studentId, createdAt: { gte: startedAt } }, select: { title: true, body: true, channel: true } });
    expect(notes.map((n) => n.title)).toEqual(expect.arrayContaining([`Đợt kiểm tra HUY-NHAM-${RUN} đã được huỷ`, 'Kết quả tổng kết đã được cập nhật']));
    expect(notes.every((n) => n.channel === 'web')).toBe(true);
    expect(notes.find((n) => n.title === 'Kết quả tổng kết đã được cập nhật')!.body).not.toMatch(/Tốt|Khá|Đạt/);
    const history = await prisma.termResultHistory.findFirstOrThrow({ where: { termResultId: snap.id, source: 'CANCEL' } });
    expect(history.reason).toBe('Nhập nhầm đợt của lớp khác');
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'assessment.cancel', targetId: wrong } });
    expect(JSON.stringify(audit.payload)).not.toMatch(/"value"/);

    // Khôi phục: chỉ BGH, có lý do; ĐTB như cũ.
    await teacher.post(`/scores/assessments/${wrong}/restore`).send({ reason: 'Huỷ nhầm' }).expect(403);
    await principal.post(`/scores/assessments/${wrong}/restore`).send({}).expect(400);
    const restored = (await principal.post(`/scores/assessments/${wrong}/restore`).send({ reason: 'Huỷ nhầm đợt' }).expect(200)).body as AssessmentDto;
    expect(restored).toMatchObject({ status: 'ACTIVE', cancelReason: null });
    expect(await average()).toBe(6);
  });
});
