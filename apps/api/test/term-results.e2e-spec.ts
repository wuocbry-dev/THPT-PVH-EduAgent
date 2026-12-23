// Bước 34 – môn đánh giá bằng nhận xét (Đạt/Chưa đạt), rèn luyện do chủ nhiệm đánh giá, xếp loại và tổng kết theo TT22,
// chốt/công bố, điều chỉnh sau chốt, kết quả sau hè. Cần PostgreSQL (CSDL test) và Redis. Dữ liệu do test tạo mang hậu tố RUN
// và được dọn khi xong; hạn nhập, khoá sổ hai học kỳ và quy tắc xếp loại được trả lại như trước khi chạy.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type {
  AssessmentDto,
  ClassSummaryDto,
  ClassTermResultsDto,
  ConductSheetDto,
  GradebookDto,
  MyTermResultsDto,
  ScoreSheetDto,
  StudentReportDto,
  TermStudentResultDto,
  TermSummaryDto,
} from '@pvh/shared';
import ExcelJS from 'exceljs';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { RateLimitService } from './../src/infrastructure/rate-limit/rate-limit.service.js';
import { newLogin } from '../src/features/users/user-emails.js';
import { clearAdjustedPolicies } from './grading-policies.js';

const PASSWORD = 'Pvh@2026';
const ADMIN = 'admin@pvh.edu.vn';
const PRINCIPAL = 'bgh@pvh.edu.vn';

const RUN = String(Date.now()).slice(-7);
const tag = (s: string) => `${s}${RUN}`;
const PAST = '2020-01-01T23:59:59+07:00';
const startedAt = new Date();

type Agent = ReturnType<typeof request.agent>;
type Person = { id: string; email: string; code: string };
type Sem = { id: bigint; start: string };

describe('Đánh giá theo TT22: nhận xét, rèn luyện, tổng kết (bước 34, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: Agent;
  let principal: Agent;
  let homeroom: Agent; // chủ nhiệm lớp K, dạy 6 môn tính điểm
  let commentTeacher: Agent; // dạy môn nhận xét C
  let studentA: Agent;
  let principalId: string;
  let sems: Sem[] = [];
  let cls: { id: string; name: string };
  let tH: Person;
  let tC: Person;
  const students: Person[] = []; // A xuất sắc, B kiểm tra lại, C rèn luyện hè, D thiếu điểm + nghỉ nhiều
  const userIds: bigint[] = [];
  const scoreSubjects: { id: bigint; name: string }[] = [];
  let commentSubject: string;
  const commentAssessments: AssessmentDto[][] = [[], []]; // theo học kỳ: TX1, TX2, GK, CK
  let missingCk: bigint; // đợt cuối kỳ HK I môn S1 mà D chưa có điểm
  let saved: {
    deadlines: { semesterId: bigint; type: 'THUONG_XUYEN' | 'GIUA_KY' | 'CUOI_KY'; deadline: Date; updatedBy: bigint }[];
    locks: { semesterId: bigint; reason: string | null; lockedBy: bigint; lockedAt: Date }[];
  };

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string, name: string): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e34.${code.toLowerCase()}@pvh.edu.vn`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: name,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER'
          ? { teacherProfile: { create: { teacherCode: code } } }
          : { studentProfile: { create: { studentCode: code, enrollments: { create: { classId: BigInt(cls.id) } } } } }),
      },
    });
    userIds.push(user.id);
    return { id: user.id.toString(), email, code };
  }

  // Điểm môn tính điểm ghi thẳng vào CSDL (đã công bố): mỗi học kỳ 2 TX + GK + CK cùng một giá trị → ĐTB = giá trị đó.
  async function seedScores(subject: { id: bigint }, semIndex: number, values: (number | null)[]) {
    const sem = sems[semIndex]!;
    const created: bigint[] = [];
    for (const [i, type] of (['THUONG_XUYEN', 'THUONG_XUYEN', 'GIUA_KY', 'CUOI_KY'] as const).entries()) {
      const a = await prisma.assessment.create({
        data: {
          code: tag(`E34-${subject.id}-${semIndex}-${i}-`),
          type,
          semesterId: sem.id,
          subjectId: subject.id,
          gradeId: type === 'THUONG_XUYEN' ? null : (await prisma.grade.findUniqueOrThrow({ where: { level: 11 } })).id,
          testDate: new Date(`${sem.start}T00:00:00Z`),
          createdBy: BigInt(principalId),
          classes: { create: { classId: BigInt(cls.id), publishedAt: new Date(), publishedBy: BigInt(principalId) } },
        },
      });
      created.push(a.id);
      const rows = students
        .map((s, j) => ({ s, v: values[j] }))
        .filter(({ s, v }) => v !== null && !(type === 'CUOI_KY' && s === students[3] && semIndex === 0 && subject === scoreSubjects[0]));
      await prisma.score.createMany({
        data: rows.map(({ s, v }) => ({ assessmentId: a.id, studentId: BigInt(s.id), classId: BigInt(cls.id), value: v!, enteredBy: BigInt(tH.id) })),
      });
      if (type === 'CUOI_KY' && semIndex === 0 && subject === scoreSubjects[0]) missingCk = a.id;
    }
    return created;
  }

  const sheetPath = (a: AssessmentDto) => `/scores/assessments/${a.id}/classes/${cls.id}`;
  const conductPath = () => `/conduct/classes/${cls.id}`;
  const termPath = (semIndex: number | null) => `/term-results/classes/${cls.id}${semIndex === null ? '' : `?semesterId=${sems[semIndex]!.id}`}`;
  const rowOf = (t: { rows: TermStudentResultDto[] }, p: Person) => t.rows.find((r) => r.studentId === p.id)!;
  const saveConduct = (agent: Agent, semIndex: number, entries: { p: Person; level: string | null; ex?: number; un?: number; comment?: string }[]) =>
    agent.put(conductPath()).send({
      semesterId: sems[semIndex]!.id.toString(),
      entries: entries.map((e) => ({ studentId: e.p.id, level: e.level, comment: e.comment ?? null, absencesExcused: e.ex ?? 0, absencesUnexcused: e.un ?? 0 })),
    });
  const lock = (semIndex: number, locked: boolean) => principal.put(`/scores/locks/${sems[semIndex]!.id}`).send({ locked, reason: 'Khoá sổ để tổng kết' });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    admin = await loginAs(ADMIN);
    principal = await loginAs(PRINCIPAL);
    principalId = (await principal.get('/auth/me').expect(200)).body.id;

    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    sems = year.semesters.map((s) => ({ id: s.id, start: s.startDate.toISOString().slice(0, 10) }));
    const semIds = sems.map((s) => s.id);
    saved = {
      deadlines: await prisma.scoreDeadline.findMany({ where: { semesterId: { in: semIds } }, select: { semesterId: true, type: true, deadline: true, updatedBy: true } }),
      locks: await prisma.scoreLock.findMany({ where: { semesterId: { in: semIds } }, select: { semesterId: true, reason: true, lockedBy: true, lockedAt: true } }),
    };
    await prisma.scoreDeadline.deleteMany({ where: { semesterId: { in: semIds } } });
    await prisma.scoreLock.deleteMany({ where: { semesterId: { in: semIds } } });

    cls = (await admin.post('/academic/classes').send({ name: tag('11TK'), gradeLevel: 11 }).expect(201)).body;
    tH = await makeUser('TEACHER', tag('E34H'), 'GV Chủ Nhiệm');
    tC = await makeUser('TEACHER', tag('E34C'), 'GV Trải Nghiệm');
    for (const [i, name] of ['An', 'Bình', 'Chi', 'Dũng'].entries()) students.push(await makeUser('STUDENT', tag(`TK${i}H`), `Học Sinh ${name}`));
    await prisma.schoolClass.update({ where: { id: BigInt(cls.id) }, data: { homeroomTeacherId: BigInt(tH.id) } });

    commentSubject = (await admin.post('/academic/subjects').send({ code: tag('NX'), name: `Trải nghiệm ${RUN}`, gradingType: 'COMMENT' }).expect(201)).body.id;
    for (let i = 1; i <= 6; i++) {
      const s = await prisma.subject.create({ data: { code: tag(`TD${i}`), name: `Môn ${i} ${RUN}` } });
      scoreSubjects.push({ id: s.id, name: s.name });
    }
    const assign = (subjectId: bigint, teacherId: string) =>
      prisma.teachingAssignment.create({ data: { classId: BigInt(cls.id), subjectId, teacherId: BigInt(teacherId), periodsPerWeek: 1 } });
    for (const s of scoreSubjects) await assign(s.id, tH.id);
    await assign(BigInt(commentSubject), tC.id);

    // ĐTB [A, B, C, D]: A 9,5 mọi môn; B môn 1 = 4 (cả năm), các môn khác 6; C 7; D 6 (thiếu CK môn 1 HK I).
    for (const semIndex of [0, 1]) {
      for (const [i, s] of scoreSubjects.entries()) await seedScores(s, semIndex, [9.5, i === 0 ? 4 : 6, 7, 6]);
    }

    homeroom = await loginAs(tH.email);
    commentTeacher = await loginAs(tC.email);
    studentA = await loginAs(students[0]!.email);
    const limits = app.get(RateLimitService);
    for (const id of [tH.id, tC.id, principalId, students[0]!.id]) {
      for (const name of ['score-write', 'score-read', 'score-export']) await limits.reset(name, id);
    }
  });

  afterAll(async () => {
    const classId = BigInt(cls.id);
    const subjectIds = [...scoreSubjects.map((s) => s.id), BigInt(commentSubject)];
    const aIds = (await prisma.assessment.findMany({ where: { subjectId: { in: subjectIds } }, select: { id: true } })).map((a) => a.id);
    const termIds = (await prisma.termResult.findMany({ where: { classId }, select: { id: true } })).map((t) => t.id);
    await prisma.scoreAdjustment.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.scoreHistory.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.conductRating.deleteMany({ where: { classId } }),
      prisma.conductHistory.deleteMany({ where: { semesterId: { in: sems.map((s) => s.id) } } }),
      prisma.termResultSubject.deleteMany({ where: { termResultId: { in: termIds } } }),
      prisma.termResultVersion.deleteMany({ where: { termResultId: { in: termIds } } }),
    ]);
    await prisma.termResult.deleteMany({ where: { id: { in: termIds } } });
    await prisma.conductRating.deleteMany({ where: { classId } });
    await prisma.editReopen.deleteMany({ where: { classId } });
    await prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.assessment.deleteMany({ where: { id: { in: aIds } } });
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          { targetType: 'assessment', targetId: { in: aIds } },
          { targetType: 'class', targetId: classId },
          {
            userId: BigInt(principalId),
            action: { in: ['score.deadline.set', 'score.lock', 'score.unlock', 'score.ranking.update', 'term.finalize', 'term.publish', 'term.summer', 'term.export', 'score.adjust.approve', 'conduct.reopen'] },
            createdAt: { gte: startedAt },
          },
        ],
      },
    });
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { channel: 'web', body: { contains: cls.name } }] } });
    const semIds = sems.map((s) => s.id);
    await prisma.scoreDeadline.deleteMany({ where: { semesterId: { in: semIds } } });
    if (saved.deadlines.length) await prisma.scoreDeadline.createMany({ data: saved.deadlines });
    await prisma.scoreLock.deleteMany({ where: { semesterId: { in: semIds } } });
    if (saved.locks.length) await prisma.scoreLock.createMany({ data: saved.locks });
    await clearAdjustedPolicies(prisma);

    await prisma.teachingAssignment.deleteMany({ where: { classId } });
    await prisma.classEnrollment.deleteMany({ where: { classId } });
    await prisma.schoolClass.updateMany({ where: { id: classId }, data: { homeroomTeacherId: null } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.schoolClass.deleteMany({ where: { id: classId } });
    await prisma.subject.deleteMany({ where: { id: { in: subjectIds } } });
    await app.close();
  });

  describe('môn đánh giá bằng nhận xét (Đạt/Chưa đạt)', () => {
    it('giáo viên tạo đợt thường xuyên, BGH tạo giữa kỳ/cuối kỳ cho môn nhận xét', async () => {
      for (const semIndex of [0, 1]) {
        const sem = sems[semIndex]!;
        const tx = () =>
          commentTeacher
            .post('/scores/assessments')
            .send({ type: 'THUONG_XUYEN', semesterId: sem.id.toString(), subjectId: commentSubject, classId: cls.id, testDate: sem.start });
        commentAssessments[semIndex]!.push((await tx().expect(201)).body, (await tx().expect(201)).body);
        for (const type of ['GIUA_KY', 'CUOI_KY'] as const) {
          const body = { type, semesterId: sem.id.toString(), subjectId: commentSubject, gradeLevel: 11, classIds: [cls.id], testDate: sem.start, code: tag(`NX${type[0]}${semIndex}-`) };
          commentAssessments[semIndex]!.push((await principal.post('/scores/assessments').send(body).expect(201)).body);
        }
      }
      const ctx = (await commentTeacher.get('/scores/context').expect(200)).body;
      expect(ctx.pairs.find((p: { subjectId: string }) => p.subjectId === commentSubject)?.gradingType).toBe('COMMENT');
    });

    it('lưới nhận Đ/CĐ/PASS/FAIL, từ chối điểm số; có lịch sử Đạt/Chưa đạt', async () => {
      const [tx1] = commentAssessments[0]!;
      const [a, b, c, d] = students;
      await commentTeacher.put(sheetPath(tx1!)).send({ entries: [{ studentId: a!.id, value: '8' }] }).expect(400);
      const res = await commentTeacher
        .put(sheetPath(tx1!))
        .send({ entries: [{ studentId: a!.id, value: 'Đ' }, { studentId: b!.id, value: 'PASS' }, { studentId: c!.id, value: 'cđ' }, { studentId: d!.id, value: null, status: 'ABSENT', note: 'Ốm' }] })
        .expect(200);
      const sheet = res.body.sheet as ScoreSheetDto;
      expect(sheet.gradingType).toBe('COMMENT');
      expect(sheet.rows.find((r) => r.studentId === a!.id)).toMatchObject({ value: null, verdict: 'PASS', status: 'GRADED' });
      expect(sheet.rows.find((r) => r.studentId === c!.id)?.verdict).toBe('FAIL');
      // Sửa C thành Đạt: lịch sử ghi cả hai giá trị.
      await commentTeacher.put(sheetPath(tx1!)).send({ entries: [{ studentId: c!.id, value: 'Đ' }] }).expect(200);
      const history = await prisma.scoreHistory.findMany({ where: { assessmentId: BigInt(tx1!.id), studentId: BigInt(c!.id) }, orderBy: { id: 'asc' } });
      expect(history.map((h) => [h.oldVerdict, h.newVerdict])).toEqual([
        [null, 'FAIL'],
        ['FAIL', 'PASS'],
      ]);
    });

    it('CSDL chặn điểm số cho môn nhận xét và chặn đổi cách đánh giá khi đã có đợt', async () => {
      const [tx1] = commentAssessments[0]!;
      await expect(
        prisma.score.update({ where: { assessmentId_studentId: { assessmentId: BigInt(tx1!.id), studentId: BigInt(students[0]!.id) } }, data: { value: 8, verdict: null } }),
      ).rejects.toThrow();
      await admin.patch(`/academic/subjects/${commentSubject}`).send({ gradingType: 'SCORE' }).expect(409);
    });

    it('nhập Excel nhận Đ/CĐ', async () => {
      const tx2 = commentAssessments[0]![1]!;
      const tpl = await commentTeacher.get(`${sheetPath(tx2)}/template`).buffer(true).parse((res, cb) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('end', () => cb(null, Buffer.concat(chunks)));
      });
      expect(tpl.status).toBe(200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(tpl.body as ExcelJS.Buffer);
      const sheet = wb.getWorksheet('Điểm')!;
      expect(sheet.getRow(1).getCell(4).value).toBe('Đánh giá');
      sheet.eachRow((row, n) => {
        if (n > 1) row.getCell(4).value = 'Đ';
      });
      const file = Buffer.from(await wb.xlsx.writeBuffer());
      const preview = (await commentTeacher.post(`${sheetPath(tx2)}/import/preview`).set('Content-Type', 'application/octet-stream').send(file).expect(200)).body;
      expect(preview.ok).toBe(4);
      expect(preview.rows[0].value).toBe('Đ');
      await commentTeacher.post(`/scores/import/${preview.previewId}/confirm`).expect(200);
    });

    it('hoàn tất đánh giá hai học kỳ (D vắng TX1 HK I nên chưa đủ), sổ điểm và bảng tổng hợp có kết quả học kỳ', async () => {
      const ids = students.map((s) => s.id);
      // HK I: TX1 đã nhập ở trên (D vắng), TX2 qua Excel; GK, CK đều Đạt. HK II: mọi lần đều Đạt.
      for (const a of commentAssessments[0]!.slice(2)) await commentTeacher.put(sheetPath(a)).send({ entries: ids.map((studentId) => ({ studentId, value: 'Đ' })) }).expect(200);
      for (const a of commentAssessments[1]!) await commentTeacher.put(sheetPath(a)).send({ entries: ids.map((studentId) => ({ studentId, value: 'Đ' })) }).expect(200);
      for (const a of commentAssessments.flat()) await commentTeacher.post(`${sheetPath(a)}/publish`).expect(200);

      const g = (await commentTeacher.get(`/scores/gradebook?classId=${cls.id}&subjectId=${commentSubject}&semesterId=${sems[0]!.id}`).expect(200)).body as GradebookDto;
      expect(g.gradingType).toBe('COMMENT');
      expect(g.requiredRegular).toBe(2);
      const gA = g.rows.find((r) => r.studentId === students[0]!.id)!;
      expect(gA.average).toBeNull();
      expect(gA.verdict).toEqual({ value: 'PASS', provisional: false, missing: [] });
      expect(g.rows.find((r) => r.studentId === students[3]!.id)!.verdict).toMatchObject({ value: null, provisional: true });

      const summary = (await homeroom.get(`/scores/classes/${cls.id}/summary?semesterId=${sems[0]!.id}`).expect(200)).body as ClassSummaryDto;
      const col = summary.subjects.findIndex((s) => s.id === commentSubject);
      expect(summary.subjects[col]!.gradingType).toBe('COMMENT');
      expect(summary.subjects.at(-1)!.id).toBe(commentSubject); // môn nhận xét xếp sau
      expect(summary.rows.find((r) => r.studentId === students[0]!.id)!.verdicts[col]?.value).toBe('PASS');

      const report = (await studentA.get('/scores/me').expect(200)).body as StudentReportDto;
      expect(report.year.find((y) => y.subjectId === commentSubject)).toMatchObject({ gradingType: 'COMMENT', average: null, verdict: { value: 'PASS' } });
    });
  });

  describe('rèn luyện (chủ nhiệm)', () => {
    it('chỉ chủ nhiệm nhập; giáo viên khác, BGH, ADMIN, học sinh bị 403', async () => {
      const body = { semesterId: sems[0]!.id.toString(), entries: [{ studentId: students[0]!.id, level: 'TOT', absencesExcused: 0, absencesUnexcused: 0 }] };
      for (const who of [commentTeacher, principal, admin, studentA]) await who.put(conductPath()).send(body).expect(403);
      for (const who of [commentTeacher, admin, studentA]) await who.get(`${conductPath()}?semesterId=${sems[0]!.id}`).expect(403);
      const view = (await principal.get(`${conductPath()}?semesterId=${sems[0]!.id}`).expect(200)).body as ConductSheetDto;
      expect(view).toMatchObject({ view: 'PRINCIPAL', canEdit: false, canReopen: true });
    });

    it('chủ nhiệm lưu theo lô, có lịch sử; số buổi nghỉ trong giới hạn', async () => {
      const [a, b, c, d] = students;
      await saveConduct(homeroom, 0, [{ p: a!, level: 'TOT', ex: 201 }]).expect(400);
      const res = await saveConduct(homeroom, 0, [
        { p: a!, level: 'TOT', comment: 'Gương mẫu' },
        { p: b!, level: 'KHA', ex: 2 },
        { p: c!, level: 'KHA' },
        { p: d!, level: 'DAT', ex: 10, un: 10 },
      ]).expect(200);
      expect(res.body).toMatchObject({ created: 4, updated: 0 });
      const sheet = res.body.sheet as ConductSheetDto;
      expect(sheet).toMatchObject({ view: 'HOMEROOM', canEdit: true });
      expect(sheet.rows.find((r) => r.studentId === a!.id)).toMatchObject({ level: 'TOT', comment: 'Gương mẫu', absencesExcused: 0 });
      await saveConduct(homeroom, 0, [{ p: a!, level: 'TOT', comment: 'Gương mẫu' }]).expect(200);
      expect(await prisma.conductHistory.count({ where: { semesterId: sems[0]!.id } })).toBe(4);
    });

    it('quá hạn cuối kỳ thì không sửa được; BGH mở lại (có lý do) thì sửa được và ghi nguồn REOPEN', async () => {
      await principal.put('/scores/deadlines').send({ semesterId: sems[0]!.id.toString(), type: 'CUOI_KY', deadline: PAST }).expect(200);
      await saveConduct(homeroom, 0, [{ p: students[1]!, level: 'TOT' }]).expect(409);
      await homeroom.post(`${conductPath()}/reopen`).send({ semesterId: sems[0]!.id.toString(), reason: 'Sửa nhầm mức', days: 2 }).expect(403);
      const reopened = (await principal.post(`${conductPath()}/reopen`).send({ semesterId: sems[0]!.id.toString(), reason: 'Sửa nhầm mức', days: 2 }).expect(200))
        .body as ConductSheetDto;
      expect(reopened.reopenedUntil).not.toBeNull();
      await saveConduct(homeroom, 0, [{ p: students[1]!, level: 'KHA', ex: 3 }]).expect(200);
      const last = await prisma.conductHistory.findFirstOrThrow({ where: { studentId: BigInt(students[1]!.id) }, orderBy: { id: 'desc' } });
      expect(last).toMatchObject({ source: 'REOPEN', oldAbsencesExcused: 2, newAbsencesExcused: 3 });
      await expect(prisma.conductHistory.delete({ where: { id: last.id } })).rejects.toThrow();
    });
  });

  describe('xếp loại, chốt và công bố học kỳ I', () => {
    it('trước khi chốt: tính lại, báo rõ thiếu dữ liệu', async () => {
      const t = (await homeroom.get(termPath(0)).expect(200)).body as ClassTermResultsDto;
      expect(t).toMatchObject({ view: 'HOMEROOM', finalized: false, locked: false, canFinalize: false });
      expect(t.subjects.at(-1)!.gradingType).toBe('COMMENT');
      expect(rowOf(t, students[0]!)).toMatchObject({ learning: 'TOT', conduct: 'TOT', finalizedAt: null });
      expect(rowOf(t, students[1]!).learning).toBe('CHUA_DAT'); // chỉ 5 môn ≥ 5,0
      expect(rowOf(t, students[2]!).learning).toBe('KHA');
      const d = rowOf(t, students[3]!);
      expect(d.learning).toBeNull();
      expect(d.learningReasons).toEqual(expect.arrayContaining([expect.stringMatching(/^Môn 1 .*: Chưa có điểm cuối kỳ$/), expect.stringMatching(/^Trải nghiệm .*: Thiếu 1 lần đánh giá thường xuyên/)]));
      await commentTeacher.get(termPath(0)).expect(403);
      await admin.get(termPath(0)).expect(403);
      await studentA.get(termPath(0)).expect(403);
    });

    it('chưa khoá sổ thì không chốt; khoá sổ rồi chốt lớp, không mở khoá được nữa', async () => {
      const body = { semesterId: sems[0]!.id.toString(), classId: cls.id };
      await homeroom.post('/term-results/finalize').send(body).expect(403);
      await admin.post('/term-results/finalize').send(body).expect(403);
      await principal.post('/term-results/finalize').send(body).expect(409);
      await lock(0, true).expect(200);
      expect((await principal.post('/term-results/finalize').send(body).expect(200)).body).toEqual({ classes: 1, students: 4, insufficient: 1, noHomeroom: [] });
      // Chốt lại không tạo bản mới.
      expect((await principal.post('/term-results/finalize').send(body).expect(200)).body.students).toBe(0);
      await lock(0, false).expect(409);
      const t = (await principal.get(termPath(0)).expect(200)).body as ClassTermResultsDto;
      expect(t).toMatchObject({ finalized: true, canFinalize: false, canPublish: true });
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'term.finalize', userId: BigInt(principalId) }, orderBy: { id: 'desc' } });
      expect(JSON.stringify(audit.payload)).not.toMatch(/TOT|KHA|CHUA_DAT|Gương mẫu/);
    });

    it('đổi quy tắc sau khi chốt: bản đã chốt giữ nguyên con số lúc chốt', async () => {
      const rules = (await principal.get('/scores/ranking').expect(200)).body;
      expect(rules.isDefault).toBe(true);
      const { isDefault: _d, note: _n, ...plain } = rules;
      await homeroom.put('/scores/ranking').send(plain).expect(403);
      await principal.put('/scores/ranking').send({ ...plain, learning: { ...plain.learning, TOT: { ...plain.learning.TOT, atLeastMin: 9.6 } } }).expect(200);
      expect(rowOf((await homeroom.get(termPath(0)).expect(200)).body, students[0]!).learning).toBe('TOT');
      // Học kỳ II chưa chốt: tính theo quy tắc mới.
      expect(rowOf((await homeroom.get(termPath(1)).expect(200)).body, students[0]!).learning).toBe('KHA');
      await clearAdjustedPolicies(prisma);
    });

    it('sửa sau khi chốt chỉ qua điều chỉnh điểm; duyệt thì bản chụp được tính lại và có lịch sử', async () => {
      const d = students[3]!;
      // Lưới đã khoá.
      await homeroom.put(`/scores/assessments/${missingCk}/classes/${cls.id}`).send({ entries: [{ studentId: d.id, value: 6 }] }).expect(409);
      const adj = (
        await homeroom
          .post('/scores/adjustments')
          .send({ assessmentId: missingCk.toString(), classId: cls.id, studentId: d.id, value: '6', reason: 'Bổ sung điểm cuối kỳ bị sót' })
          .expect(201)
      ).body;
      // Vắng TX1 môn nhận xét: bổ sung kết quả qua điều chỉnh (môn nhận xét nhận Đ/CĐ).
      const adj2 = (
        await commentTeacher
          .post('/scores/adjustments')
          .send({ assessmentId: commentAssessments[0]![0]!.id, classId: cls.id, studentId: d.id, value: 'Đ', reason: 'Đã đánh giá bù sau khi ốm' })
          .expect(201)
      ).body;
      expect(adj2).toMatchObject({ newVerdict: 'PASS', oldStatus: 'ABSENT' });
      for (const id of [adj.id, adj2.id]) await principal.post(`/scores/adjustments/${id}/approve`).send({}).expect(200);
      const t = (await homeroom.get(termPath(0)).expect(200)).body as ClassTermResultsDto;
      expect(rowOf(t, d)).toMatchObject({ learning: 'DAT' }); // 6 môn = 6,0 → Đạt (môn nhận xét Đạt, mọi môn ≥ 5 nhưng chưa có 6 môn ≥ 6,5)
      const snap = await prisma.termResult.findFirstOrThrow({ where: { studentId: BigInt(d.id), term: 1 }, include: { versions: { orderBy: { version: 'asc' } } } });
      expect(snap.versions.map((v) => v.source)).toEqual(['FINALIZE', 'ADJUST', 'ADJUST']);
      // Phiên bản cũ không sửa, không xoá được; phiên bản mới phải tăng liên tiếp.
      const key = { termResultId: snap.id, version: 1 };
      await expect(prisma.termResultVersion.updateMany({ where: key, data: { learning: 'TOT' } })).rejects.toThrow();
      await expect(prisma.termResultSubject.deleteMany({ where: key })).rejects.toThrow();
      await expect(prisma.termResultVersion.create({ data: { ...key, version: 9, source: 'ADJUST', changedBy: BigInt(principalId) } })).rejects.toThrow();
    });

    it('công bố cho học sinh: trước đó em không thấy gì, sau đó thấy kết quả của mình; thông báo không kèm xếp loại', async () => {
      expect(((await studentA.get('/term-results/me').expect(200)).body as MyTermResultsDto).periods).toEqual([]);
      await admin.get('/term-results/me').expect(403);
      await principal.post('/term-results/publish').send({ semesterId: sems[0]!.id.toString(), classId: cls.id }).expect(200);
      await principal.post('/term-results/publish').send({ semesterId: sems[0]!.id.toString(), classId: cls.id }).expect(409);
      const mine = (await studentA.get('/term-results/me').expect(200)).body as MyTermResultsDto;
      expect(mine.periods).toHaveLength(1);
      expect(mine.periods[0]).toMatchObject({ periodName: 'Học kỳ I', result: { studentId: students[0]!.id, learning: 'TOT', conduct: 'TOT' } });
      expect(mine.note).toContain('Thông tư 22');
      const notes = await prisma.notification.findMany({ where: { userId: BigInt(students[0]!.id), title: { contains: 'tổng kết' } } });
      expect(notes).toHaveLength(1);
      expect(notes[0]!.channel).toBe('web');
      expect(`${notes[0]!.title} ${notes[0]!.body}`).not.toMatch(/Tốt|Khá|Chưa đạt|Đạt/);
    });
  });

  describe('tổng kết cả năm và kết quả sau hè', () => {
    it('rèn luyện học kỳ II, khoá sổ, chốt cả năm: lên lớp, kiểm tra lại, rèn luyện hè, ở lại lớp, danh hiệu', async () => {
      const [a, b, c, d] = students;
      await saveConduct(homeroom, 1, [
        { p: a!, level: 'TOT' },
        { p: b!, level: 'KHA' },
        { p: c!, level: 'CHUA_DAT', comment: 'Vi phạm nội quy nhiều lần' },
        { p: d!, level: 'DAT', ex: 20, un: 6 },
      ]).expect(200);
      await principal.post('/term-results/finalize').send({ semesterId: null, classId: cls.id }).expect(409); // HK II chưa khoá
      await lock(1, true).expect(200);
      expect((await principal.post('/term-results/finalize').send({ semesterId: null, classId: cls.id }).expect(200)).body.students).toBe(4);

      const t = (await homeroom.get(termPath(null)).expect(200)).body as ClassTermResultsDto;
      expect(t).toMatchObject({ periodName: 'Cả năm', finalized: true });
      expect(rowOf(t, a!)).toMatchObject({ learning: 'TOT', conduct: 'TOT', outcome: 'LEN_LOP', title: 'XUAT_SAC' });
      expect(rowOf(t, b!)).toMatchObject({ learning: 'CHUA_DAT', conduct: 'KHA', outcome: 'KIEM_TRA_LAI', title: null });
      expect(rowOf(t, c!)).toMatchObject({ conduct: 'CHUA_DAT', outcome: 'REN_LUYEN_HE' });
      expect(rowOf(t, d!)).toMatchObject({ absences: { excused: 30, unexcused: 16 }, outcome: 'O_LAI_LOP' });
      expect(rowOf(t, d!).outcomeReasons).toEqual(['Nghỉ 46 buổi trong năm (quá 45 buổi)']);
      const col = t.subjects.findIndex((s) => s.id === scoreSubjects[0]!.id.toString());
      expect(rowOf(t, b!).subjects[col]).toMatchObject({ average: 4, retestEligible: true });
      expect(rowOf(t, b!).subjects[col + 1]).toMatchObject({ average: 6, retestEligible: false });
      expect(t.canEnterSummer).toBe(false); // chủ nhiệm chỉ xem
      expect(((await principal.get(termPath(null)).expect(200)).body as ClassTermResultsDto).canEnterSummer).toBe(true);
    });

    it('tổng kết khối/trường (BGH): số lượng từng mức, danh sách cần xử lý; người khác bị 403', async () => {
      const s = (await principal.get('/term-results/summary?gradeLevel=11').expect(200)).body as TermSummaryDto;
      const g = s.byClass.find((x) => x.classId === cls.id)!;
      expect(g).toMatchObject({ students: 4, finalized: 4 });
      expect(g.outcomes).toMatchObject({ LEN_LOP: 1, KIEM_TRA_LAI: 1, REN_LUYEN_HE: 1, O_LAI_LOP: 1 });
      expect(g.titles.XUAT_SAC).toBe(1);
      expect(s.students.filter((x) => x.classId === cls.id).map((x) => x.outcome ?? '').sort((a, b) => a.localeCompare(b))).toEqual(['KIEM_TRA_LAI', 'LEN_LOP', 'O_LAI_LOP', 'REN_LUYEN_HE']);
      for (const who of [homeroom, admin, studentA]) await who.get('/term-results/summary').expect(403);
      const file = await principal.get('/term-results/summary/export?gradeLevel=11').expect(200);
      expect(file.headers['content-type']).toContain('spreadsheetml');
      await homeroom.get(`/term-results/classes/${cls.id}/export`).expect(200);
    });

    it('kết quả sau hè: chỉ môn được kiểm tra lại; điểm kiểm tra lại thay ĐTB cả năm; phải đạt cả hai mới lên lớp', async () => {
      const [a, b, c] = students;
      const s1 = scoreSubjects[0]!.id.toString();
      const s2 = scoreSubjects[1]!.id.toString();
      const summer = (p: Person, body: object) => principal.put(`/term-results/students/${p.id}/summer`).send(body);
      await homeroom.put(`/term-results/students/${b!.id}/summer`).send({ retest: [{ subjectId: s1, value: '6' }], summer: null }).expect(403);
      await summer(a!, { retest: null, summer: 'PASS' }).expect(409);
      await summer(b!, { retest: [{ subjectId: s2, value: '7' }], summer: null }).expect(400);
      await summer(b!, { retest: null, summer: 'PASS' }).expect(400);
      const rb = (await summer(b!, { retest: [{ subjectId: s1, value: '6,5' }], summer: null }).expect(200)).body as TermStudentResultDto;
      expect(rb).toMatchObject({ initialOutcome: 'KIEM_TRA_LAI', relearning: 'DAT', outcome: 'LEN_LOP', retestDone: true });
      const rc = (await summer(c!, { retest: null, summer: 'FAIL' }).expect(200)).body as TermStudentResultDto;
      expect(rc).toMatchObject({ initialOutcome: 'REN_LUYEN_HE', outcome: 'O_LAI_LOP', summer: 'FAIL' });
      const snap = await prisma.termResult.findFirstOrThrow({ where: { studentId: BigInt(b!.id), term: null }, include: { versions: true } });
      expect(snap.versions.map((v) => v.source)).toEqual(expect.arrayContaining(['FINALIZE', 'SUMMER']));
      const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'term.summer' }, orderBy: { id: 'desc' } });
      expect(JSON.stringify(audit.payload)).not.toMatch(/6,5|6\.5|FAIL|O_LAI_LOP/);
    });
  });
});
