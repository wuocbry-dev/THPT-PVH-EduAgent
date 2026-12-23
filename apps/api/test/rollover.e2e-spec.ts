// Bước 35 – kết thúc năm học và chuyển sang năm mới, e2e trọn vòng trên CSDL test. Test dựng một năm học A riêng (đặt tạm làm
// năm hiện hành) có lớp 10–12 và học sinh với đủ các kết quả (lên lớp, ở lại, kiểm tra lại, ra trường, nghỉ học, xếp lại theo
// tổ hợp), chạy trình hướng dẫn, kiểm tra năm cũ chỉ đọc, hoàn tác; xong thì dọn sạch và trả lại năm hiện hành của seed.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  DEFAULT_RANKING_RULES,
  DEFAULT_SCORE_FORMULA,
  type ClassTermResultsDto,
  type MyAcademicDto,
  type RolloverCheckDto,
  type RolloverDraftDto,
  type RolloverPendingDto,
  type RolloverPlanInput,
  type RolloverPreviewDto,
  type RolloverStatusDto,
  type ScoreContextDto,
  type ScoreSheetDto,
  type StudentReportDto,
  type YearOutcome,
} from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { hashPassword } from './../src/features/auth/password.js';
import { RolloverService } from './../src/features/rollover/rollover.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { resetLimits } from './reset-limits.js';
import { ensureCombination } from '../src/features/academic/catalog.js';
import { classNameOf } from '../src/features/academic/class-name.js';
import { newLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const ADMIN = 'admin@pvh.edu.vn';
const PRINCIPAL = 'bgh@pvh.edu.vn';
const RUN = String(Date.now()).slice(-6);
const YEAR_A = '2081-2082';
const YEAR_B = '2082-2083';
const startedAt = new Date();

type Agent = ReturnType<typeof request.agent>;
type Person = { id: bigint; email: string; code: string };

describe('Kết thúc năm học và chuyển năm (bước 35, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: Agent;
  let principal: Agent;
  let teacher: Agent;
  let principalId: bigint;
  let seedYearId: bigint;
  let yearA: { id: bigint; sems: bigint[] };
  const cls: Record<string, bigint> = {};
  let math: bigint;
  let physics: bigint;
  let tH: Person;
  let tLocked: Person;
  const st: Record<'promote' | 'repeat' | 'retest' | 'grad' | 'dropped' | 'low', Person> = {} as never;
  const userIds: bigint[] = [];
  let draftAssessment: bigint; // đợt TX lớp 10Z1 còn nháp (việc dở ở bước kiểm tra)
  let pubAssessment: bigint; // đợt TX lớp 10Z1 đã công bố (điều chỉnh điểm năm cũ)
  let grad12Assessment: bigint; // đợt lớp 12Z1 đã công bố (bảng đợt thi–lớp năm cũ còn em ra trường)
  const skips = [{ key: 'UNPUBLISHED_ASSESSMENTS' as const, reason: 'Đợt thử của test, không cần công bố' }];

  async function loginAs(identifier: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string, extra: { locked?: boolean; classId?: bigint } = {}): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e35.${code.toLowerCase()}@pvh.edu.vn`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: `${role === 'TEACHER' ? 'GV' : 'HS'} ${code}`,
        passwordHash: await hashPassword(PASSWORD),
        status: extra.locked ? 'LOCKED' : 'ACTIVE',
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER'
          ? { teacherProfile: { create: { teacherCode: code } } }
          : { studentProfile: { create: { studentCode: code } }, enrollments: { create: { classId: extra.classId! } } }),
      },
    });
    userIds.push(user.id);
    return { id: user.id, email, code };
  }

  // Bản chụp tổng kết cả năm (như khi BGH đã chốt và công bố), có ĐTB cả năm của Toán và Vật lí (môn lựa chọn).
  async function snapshot(p: Person, classId: bigint, className: string, outcome: YearOutcome, avg: { math: number; physics: number }) {
    const subject = (id: bigint, code: string, name: string, average: number) => ({
      subjectId: id.toString(),
      subjectCode: code,
      subjectName: name,
      gradingType: 'SCORE',
      average,
      verdict: null,
      provisional: false,
      missing: [],
      exempt: false,
      retestEligible: average < 5,
      retest: null,
    });
    await prisma.termResult.create({
      data: {
        schoolYearId: yearA.id,
        semesterId: null,
        studentId: p.id,
        classId,
        learning: outcome === 'KIEM_TRA_LAI' || outcome === 'O_LAI_LOP' ? 'CHUA_DAT' : 'KHA',
        conduct: 'TOT',
        absences: 0,
        initialOutcome: outcome,
        outcome,
        data: {
          studentCode: p.code,
          fullName: `HS ${p.code}`,
          className,
          subjects: [subject(math, 'TOAN', 'Toán', avg.math), subject(physics, 'LI', 'Vật lí', avg.physics)],
          learningReasons: [],
          conductComment: null,
          absences: { excused: 0, unexcused: 0 },
          outcomeReasons: [],
          relearning: null,
          retest: null,
        },
        rules: JSON.parse(JSON.stringify({ ranking: DEFAULT_RANKING_RULES, formula: DEFAULT_SCORE_FORMULA })) as object,
        finalizedBy: principalId,
        publishedAt: new Date(),
      },
    });
  }

  async function assessment(code: string, classId: bigint, status: 'DRAFT' | 'PUBLISHED', scores: { p: Person; value: number }[]) {
    const a = await prisma.assessment.create({
      data: {
        code: `E35-${code}-${RUN}`,
        type: 'THUONG_XUYEN',
        semesterId: yearA.sems[0]!,
        subjectId: math,
        testDate: new Date('2081-10-01T00:00:00Z'),
        createdBy: tH.id,
        classes: { create: { classId, publishedAt: status === 'PUBLISHED' ? new Date() : null, publishedBy: status === 'PUBLISHED' ? principalId : null } },
      },
    });
    if (scores.length) {
      await prisma.score.createMany({ data: scores.map((s) => ({ assessmentId: a.id, studentId: s.p.id, classId, value: s.value, enteredBy: tH.id })) });
    }
    return a.id;
  }

  // Kế hoạch theo đúng gợi ý của server; em có môn lựa chọn yếu được xếp lại sang lớp khác tổ hợp.
  function planFrom(draft: RolloverDraftDto): RolloverPlanInput {
    // Em lớp 10Z2 (KHXH) có Vật lí yếu nhưng BGH xếp sang 11Z1 (KHTN) theo nguyện vọng: khác lớp kế tiếp gợi ý (11Z2).
    const lowTarget = draft.classes.find((c) => c.fromClassId === cls['10Z1']!.toString() && c.gradeLevel === 11)!.key;
    return {
      skips,
      year: draft.year,
      classes: draft.classes.map(({ fromClassName: _f, unusualName: _u, homeroomName: _h, ...c }) => c),
      students: draft.students
        .filter((s) => s.status === 'STUDYING')
        .map((s) => {
          if (s.studentId === st.low.id.toString()) return { studentId: s.studentId, action: 'CLASS' as const, classKey: lowTarget, note: 'Xếp lại theo tổ hợp' };
          const action = s.group === 'PROMOTE' || s.group === 'REPEAT' ? ('CLASS' as const) : (s.group as 'PENDING' | 'GRADUATE');
          return { studentId: s.studentId, action, classKey: action === 'CLASS' ? s.suggestedClassKey : null, note: null };
        }),
      copyGradeQuotas: true,
      overrides: draft.overrides.filter((o) => o.toClassKey).map((o) => ({ fromClassId: o.fromClassId, subjectId: o.subjectId, toClassKey: o.toClassKey!, periodsPerWeek: o.periodsPerWeek })),
      assignments: draft.assignments.map(({ teacherName: _t, subjectName: _s, fromClassName: _c, ...a }) => a),
    };
  }

  const yearBId = async () => (await prisma.schoolYear.findUnique({ where: { name: YEAR_B } }))?.id ?? null;
  const enrollmentIn = async (p: Person, yearId: bigint) =>
    prisma.classEnrollment.findFirst({ where: { studentId: p.id, class: { schoolYearId: yearId } }, include: { class: { include: { grade: true } } } });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    await resetLimits(app, ['score-read', 'score-write']);
    admin = await loginAs(ADMIN);
    principal = await loginAs(PRINCIPAL);
    principalId = BigInt((await principal.get('/auth/me').expect(200)).body.id);
    seedYearId = (await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true } })).id;
    math = (await prisma.subject.findUniqueOrThrow({ where: { code: 'TOAN' } })).id;
    const li = await prisma.subject.findUniqueOrThrow({ where: { code: 'LI' } });
    expect(li.isElective).toBe(true); // seed đánh dấu môn lựa chọn theo GDPT 2018
    physics = li.id;

    // Năm học A (tạm làm năm hiện hành), hai học kỳ.
    const year = await prisma.schoolYear.create({
      data: {
        name: YEAR_A,
        startDate: new Date('2081-09-05T00:00:00Z'),
        endDate: new Date('2082-05-31T00:00:00Z'),
        semesters: {
          create: [
            { number: 1, startDate: new Date('2081-09-05T00:00:00Z'), endDate: new Date('2082-01-15T00:00:00Z') },
            { number: 2, startDate: new Date('2082-01-20T00:00:00Z'), endDate: new Date('2082-05-31T00:00:00Z') },
          ],
        },
      },
      include: { semesters: { orderBy: { number: 'asc' } } },
    });
    yearA = { id: year.id, sems: year.semesters.map((s) => s.id) };
    await prisma.schoolYear.update({ where: { id: seedYearId }, data: { isCurrent: false } });
    await prisma.schoolYear.update({ where: { id: yearA.id }, data: { isCurrent: true } });

    tH = await makeUser('TEACHER', `GVR${RUN}`);
    tLocked = await makeUser('TEACHER', `GVK${RUN}`, { locked: true });
    teacher = await loginAs(tH.email);
    const grades = new Map((await prisma.grade.findMany()).map((g) => [g.level, g.id]));
    for (const [name, level, combo, homeroom] of [
      ['10Z1', 10, 'Khoa học tự nhiên', tH.id],
      ['10Z2', 10, 'Khoa học xã hội', null],
      ['11Z1', 11, 'Khoa học tự nhiên', tLocked.id],
      ['12Z1', 12, 'Khoa học tự nhiên', null],
    ] as const) {
      const c = await prisma.schoolClass.create({ data: { section: name.slice(2), gradeId: grades.get(level)!, schoolYearId: yearA.id, combinationId: await ensureCombination(prisma, combo), homeroomTeacherId: homeroom } });
      cls[name] = c.id;
    }
    st.promote = await makeUser('STUDENT', `HSP${RUN}`, { classId: cls['10Z1'] });
    st.repeat = await makeUser('STUDENT', `HSR${RUN}`, { classId: cls['10Z1'] });
    st.low = await makeUser('STUDENT', `HSL${RUN}`, { classId: cls['10Z2'] });
    st.retest = await makeUser('STUDENT', `HST${RUN}`, { classId: cls['11Z1'] });
    st.dropped = await makeUser('STUDENT', `HSD${RUN}`, { classId: cls['11Z1'] });
    st.grad = await makeUser('STUDENT', `HSG${RUN}`, { classId: cls['12Z1'] });
    await prisma.classEnrollment.updateMany({
      where: { studentId: st.dropped.id },
      data: { status: 'DROPPED', leftAt: new Date('2082-01-10T00:00:00Z'), note: 'Nghỉ học' },
    });

    await snapshot(st.promote, cls['10Z1']!, '10Z1', 'LEN_LOP', { math: 8, physics: 7 });
    await snapshot(st.repeat, cls['10Z1']!, '10Z1', 'O_LAI_LOP', { math: 3, physics: 4 });
    await snapshot(st.low, cls['10Z2']!, '10Z2', 'LEN_LOP', { math: 7, physics: 4 });
    await snapshot(st.retest, cls['11Z1']!, '11Z1', 'KIEM_TRA_LAI', { math: 3.5, physics: 6 });
    await snapshot(st.grad, cls['12Z1']!, '12Z1', 'HOAN_THANH', { math: 8, physics: 8 });

    // Định mức, ghi đè theo lớp, phân công (một giáo viên đã khoá).
    await prisma.subjectPeriodQuota.createMany({
      data: [
        { schoolYearId: yearA.id, gradeId: grades.get(10)!, subjectId: math, periodsPerWeek: 3 },
        { schoolYearId: yearA.id, gradeId: grades.get(11)!, subjectId: math, periodsPerWeek: 4 },
      ],
    });
    await prisma.classPeriodQuota.create({ data: { classId: cls['10Z1']!, subjectId: math, periodsPerWeek: 5 } });
    await prisma.teachingAssignment.createMany({
      data: [
        { classId: cls['10Z1']!, subjectId: math, teacherId: tH.id, periodsPerWeek: 5 },
        { classId: cls['11Z1']!, subjectId: math, teacherId: tLocked.id, periodsPerWeek: 4 },
        { classId: cls['12Z1']!, subjectId: math, teacherId: tH.id, periodsPerWeek: 4 },
      ],
    });
    draftAssessment = await assessment('NHAP', cls['10Z1']!, 'DRAFT', []);
    pubAssessment = await assessment('CB', cls['10Z1']!, 'PUBLISHED', [{ p: st.promote, value: 7 }]);
    grad12Assessment = await assessment('L12', cls['12Z1']!, 'PUBLISHED', [{ p: st.grad, value: 9 }]);
  });

  afterAll(async () => {
    const years = (await prisma.schoolYear.findMany({ where: { name: { in: [YEAR_A, YEAR_B] } }, select: { id: true } })).map((y) => y.id);
    const semIds = (await prisma.semester.findMany({ where: { schoolYearId: { in: years } }, select: { id: true } })).map((s) => s.id);
    const classIds = (await prisma.schoolClass.findMany({ where: { schoolYearId: { in: years } }, select: { id: true } })).map((c) => c.id);
    const aIds = (await prisma.assessment.findMany({ where: { semesterId: { in: semIds } }, select: { id: true } })).map((a) => a.id);
    const termIds = (await prisma.termResult.findMany({ where: { schoolYearId: { in: years } }, select: { id: true } })).map((t) => t.id);
    await prisma.scoreAdjustment.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL thpt.allow_history_purge = 'on'`),
      prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.scoreHistory.deleteMany({ where: { assessmentId: { in: aIds } } }),
      prisma.termResultHistory.deleteMany({ where: { termResultId: { in: termIds } } }),
      prisma.conductRating.deleteMany({ where: { classId: { in: classIds } } }),
      prisma.conductHistory.deleteMany({ where: { semester: { schoolYearId: { in: years } } } }),
    ]);
    await prisma.termResult.deleteMany({ where: { id: { in: termIds } } });
    await prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.assessment.deleteMany({ where: { id: { in: aIds } } });
    await prisma.editReopen.deleteMany({ where: { classId: { in: classIds } } });
    await prisma.yearRollover.deleteMany({ where: { OR: [{ fromYearId: { in: years } }, { toYearId: { in: years } }] } });
    await prisma.teachingAssignment.deleteMany({ where: { class: { schoolYearId: { in: years } } } });
    await prisma.classPeriodQuota.deleteMany({ where: { classId: { in: classIds } } });
    await prisma.subjectPeriodQuota.deleteMany({ where: { schoolYearId: { in: years } } });
    await prisma.classEnrollment.deleteMany({ where: { class: { schoolYearId: { in: years } } } });
    await prisma.schoolClass.deleteMany({ where: { id: { in: classIds } } });
    await prisma.schoolYear.updateMany({ where: { id: { in: years } }, data: { isCurrent: false } });
    await prisma.schoolYear.update({ where: { id: seedYearId }, data: { isCurrent: true } });
    await prisma.schoolYear.deleteMany({ where: { id: { in: years } } });
    await prisma.auditLog.deleteMany({
      where: {
        OR: [
          { userId: { in: userIds } },
          {
            createdAt: { gte: startedAt },
            action: { in: ['academic.year_rollover', 'academic.year_rollover_undo', 'academic.rollover_place', 'academic.graduate_lock', 'score.adjust.reopen', 'score.adjust.approve', 'term.summer'] },
          },
        ],
      },
    });
    await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { createdAt: { gte: startedAt }, body: { contains: '10Z1' } }] } });
    await prisma.userToken.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await app.close();
  });

  it('ADMIN chỉ xem trạng thái lần chuyển (không có kết quả học sinh); trình hướng dẫn chỉ BGH', async () => {
    const status = (await admin.get('/rollover/status').expect(200)).body as RolloverStatusDto;
    expect(status.canRun).toBe(false);
    expect(status.pendingCount).toBeNull();
    for (const path of ['/rollover/check', '/rollover/draft', '/rollover/pending']) await admin.get(path).expect(403);
  });

  it('kiểm tra năm cũ: chưa khoá sổ thì không đi tiếp được; việc dở bỏ qua được nếu ghi lý do', async () => {
    let check = (await principal.get('/rollover/check').expect(200)).body as RolloverCheckDto;
    expect(check.fromYear?.name).toBe(YEAR_A);
    expect(check.items.find((i) => i.key === 'SEMESTER_UNLOCKED')).toMatchObject({ hard: true, count: 2 });
    expect(check.items.find((i) => i.key === 'UNPUBLISHED_ASSESSMENTS')).toMatchObject({ hard: false, count: 1 });

    const draft = (await principal.get('/rollover/draft').expect(200)).body as RolloverDraftDto;
    const blocked = (await principal.post('/rollover/preview').send(planFrom(draft)).expect(200)).body as RolloverPreviewDto;
    expect(blocked.ok).toBe(false);
    expect(blocked.errors.join(' ')).toMatch(/Học kỳ chưa khoá sổ/);
    await principal.post('/rollover').send(planFrom(draft)).expect(400);

    await prisma.scoreLock.createMany({ data: yearA.sems.map((semesterId) => ({ semesterId, lockedBy: principalId, reason: 'Khoá sổ cuối năm' })) });
    check = (await principal.get('/rollover/check').expect(200)).body as RolloverCheckDto;
    expect(check.items.map((i) => i.key)).toEqual(['UNPUBLISHED_ASSESSMENTS']);
    const noReason = (await principal.post('/rollover/preview').send({ ...planFrom(draft), skips: [] }).expect(200)).body as RolloverPreviewDto;
    expect(noReason.errors.join(' ')).toMatch(/ghi lý do bỏ qua/);
  });

  it('gợi ý: lớp kế tiếp, lớp 10 mới trống, nhóm học sinh, môn lựa chọn yếu, phân công và ghi đè định mức', async () => {
    const draft = (await principal.get('/rollover/draft').expect(200)).body as RolloverDraftDto;
    expect(draft.year).toMatchObject({ name: YEAR_B, startDate: '2082-09-05', endDate: '2083-05-31' });
    expect(draft.classes.map((c) => `${c.name}/${c.gradeLevel}`).sort()).toEqual(['10Z1/10', '10Z2/10', '11Z1/11', '11Z2/11', '12Z1/12']);
    const new10 = draft.classes.find((c) => c.name === '10Z1')!;
    expect(new10).toMatchObject({ subjectCombo: null, homeroomTeacherId: null });
    const c11 = draft.classes.find((c) => c.name === '11Z1')!;
    expect(c11).toMatchObject({ subjectCombo: 'Khoa học tự nhiên', homeroomTeacherId: tH.id.toString() });
    expect(draft.classes.find((c) => c.name === '12Z1')!.homeroomTeacherId).toBeNull(); // chủ nhiệm cũ đã khoá

    const group = (p: Person) => draft.students.find((s) => s.studentId === p.id.toString())!;
    expect(group(st.promote)).toMatchObject({ group: 'PROMOTE', suggestedClassKey: c11.key, lowElectives: 0 });
    expect(group(st.repeat)).toMatchObject({ group: 'REPEAT', suggestedClassKey: new10.key });
    expect(group(st.retest)).toMatchObject({ group: 'PENDING', suggestedClassKey: null });
    expect(group(st.grad)).toMatchObject({ group: 'GRADUATE' });
    expect(group(st.dropped)).toMatchObject({ group: 'LEFT' });
    expect(group(st.low)).toMatchObject({ group: 'PROMOTE', lowElectives: 1 });
    expect(group(st.low).electives).toEqual([{ subjectId: physics.toString(), subjectName: 'Vật lí', average: 4 }]);

    expect(draft.assignments).toEqual([expect.objectContaining({ classKey: c11.key, teacherId: tH.id.toString(), subjectId: math.toString(), periodsPerWeek: 4 })]);
    expect(draft.skippedAssignments).toEqual([expect.objectContaining({ className: '11Z1', reason: expect.stringMatching(/đã bị khoá/) })]);
    expect(draft.overrides).toEqual([expect.objectContaining({ fromClassName: '10Z1', periodsPerWeek: 5, toClassKey: c11.key })]);
    expect(draft.gradeQuotas).toBe(2);
  });

  it('xem trước: số lượng từng nhóm, em xếp lại khác lớp gợi ý; rồi chuyển năm học trong một lần', async () => {
    const draft = (await principal.get('/rollover/draft').expect(200)).body as RolloverDraftDto;
    const plan = planFrom(draft);
    const preview = (await principal.post('/rollover/preview').send(plan).expect(200)).body as RolloverPreviewDto;
    expect(preview.errors).toEqual([]);
    expect(preview.summary).toMatchObject({ promote: 2, repeat: 1, pending: 1, graduate: 1, left: 1, reassigned: 1, classes: 5, assignments: 1, overrides: 1, gradeQuotas: 2 });
    expect(preview.classes.find((c) => c.name === '11Z1')!.students).toEqual(
      expect.arrayContaining([expect.objectContaining({ studentCode: st.low.code, reassigned: true }), expect.objectContaining({ studentCode: st.promote.code, reassigned: false })]),
    );
    expect(preview.classes.find((c) => c.name === '11Z2')!.students).toEqual([]);

    const status = (await principal.post('/rollover').send(plan).expect(201)).body as RolloverStatusDto;
    expect(status.currentYear?.name).toBe(YEAR_B);
    expect(status.latest).toMatchObject({ fromYearName: YEAR_A, toYearName: YEAR_B, canUndo: true, undoBlockers: [] });
    expect(status.latest!.summary).toMatchObject({ reassigned: 1 });
    expect(status.pendingCount).toBe(1);

    const b = (await yearBId())!;
    expect(classNameOf((await enrollmentIn(st.promote, b))?.class)).toBe('11Z1');
    expect(classNameOf((await enrollmentIn(st.repeat, b))?.class)).toBe('10Z1');
    expect(await enrollmentIn(st.low, b)).toMatchObject({ note: 'Xếp lại theo tổ hợp', class: expect.objectContaining({ section: 'Z1', grade: expect.objectContaining({ level: 11 }) }) });
    expect(await enrollmentIn(st.retest, b)).toBeNull();
    expect(await enrollmentIn(st.dropped, b)).toBeNull();
    expect(await enrollmentIn(st.grad, b)).toBeNull();
    const graduated = await enrollmentIn(st.grad, yearA.id);
    expect(graduated?.status).toBe('GRADUATED');
    expect(graduated!.leftAt! > new Date('2082-05-31T00:00:00Z')).toBe(true);
    // Năm cũ giữ nguyên lớp của em đã học (điểm, tổng kết năm cũ không đổi).
    expect((await enrollmentIn(st.promote, yearA.id))?.status).toBe('STUDYING');

    const b11 = await prisma.schoolClass.findFirstOrThrow({ where: { schoolYearId: b, grade: { level: 11 }, section: 'Z1' } });
    expect(b11.homeroomTeacherId).toBe(tH.id);
    expect(await prisma.teachingAssignment.findMany({ where: { class: { schoolYearId: b } }, select: { classId: true, teacherId: true, periodsPerWeek: true } })).toEqual([
      { classId: b11.id, teacherId: tH.id, periodsPerWeek: 4 },
    ]);
    expect(await prisma.classPeriodQuota.findMany({ where: { class: { schoolYearId: b } }, select: { classId: true, periodsPerWeek: true } })).toEqual([{ classId: b11.id, periodsPerWeek: 5 }]);
    expect(await prisma.subjectPeriodQuota.count({ where: { schoolYearId: b } })).toBe(2);

    // Thông báo kênh web chỉ có tên lớp; audit chỉ số lượng.
    const note = await prisma.notification.findFirstOrThrow({ where: { userId: st.promote.id, title: { contains: YEAR_B } } });
    expect(note).toMatchObject({ channel: 'web' });
    expect(note.body).toMatch(/lớp của em: 11Z1/);
    expect(note.body).not.toMatch(/Lên lớp|Ở lại|Khá|Tốt/);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'academic.year_rollover', createdAt: { gte: startedAt } }, orderBy: { id: 'desc' } });
    expect(JSON.stringify(audit.payload)).not.toContain(st.promote.id.toString());
    expect(JSON.stringify(audit.payload)).not.toContain(st.promote.code);

    // Không chạy lại được (năm mới chưa khoá sổ, năm A không còn hiện hành).
    await principal.post('/rollover').send(plan).expect(400);
  });

  it('cổng học sinh: lớp mới, chờ xếp lớp, đã ra trường (vẫn xem điểm năm cũ)', async () => {
    const me = async (p: Person) => (await (await loginAs(p.email)).get('/academic/me').expect(200)).body as MyAcademicDto;
    expect(await me(st.promote)).toMatchObject({ schoolYearName: YEAR_B, className: '11Z1', enrollmentStatus: 'STUDYING', pendingPlacement: false });
    expect(await me(st.retest)).toMatchObject({ className: null, pendingPlacement: true, lastSchoolYearName: YEAR_A });
    expect(await me(st.grad)).toMatchObject({ className: null, enrollmentStatus: 'GRADUATED', lastSchoolYearName: YEAR_A });

    const grad = await loginAs(st.grad.email);
    const report = (await grad.get('/scores/me').expect(200)).body as StudentReportDto;
    expect(report.schoolYearName).toBe(YEAR_A);
    expect(report.years.map((y) => y.name)).toContain(YEAR_A);
    const promote = await loginAs(st.promote.email);
    const mine = (await promote.get('/scores/me').expect(200)).body as StudentReportDto;
    expect(mine.schoolYearName).toBe(YEAR_B);
    const past = (await promote.get(`/scores/me?schoolYearId=${yearA.id}`).expect(200)).body as StudentReportDto;
    expect(past).toMatchObject({ schoolYearName: YEAR_A, className: '10Z1' });
    await promote.get(`/scores/me?schoolYearId=${seedYearId}`).expect(403); // không phải năm của em
  });

  it('năm cũ chỉ đọc: không nhập điểm, rèn luyện, phân công, lớp; vẫn xem sổ điểm và tổng kết (em ra trường không bị gắn nhãn)', async () => {
    const closed = /đã kết thúc, chỉ xem được/;
    const save = await teacher
      .put(`/scores/assessments/${draftAssessment}/classes/${cls['10Z1']}`)
      .send({ entries: [{ studentId: st.repeat.id.toString(), value: '6' }] })
      .expect(409);
    expect(save.body.message).toMatch(closed);
    const tx = await principal
      .post('/scores/assessments')
      .send({ type: 'GIUA_KY', semesterId: yearA.sems[1]!.toString(), subjectId: math.toString(), gradeLevel: 10, testDate: '2082-03-01' })
      .expect(409);
    expect(tx.body.message).toMatch(closed);
    await teacher
      .put(`/conduct/classes/${cls['10Z1']}`)
      .send({ semesterId: yearA.sems[1]!.toString(), entries: [{ studentId: st.repeat.id.toString(), level: 'KHA', absencesExcused: 0, absencesUnexcused: 0 }] })
      .expect(409);
    await principal
      .post('/teaching/assignments')
      .send({ classId: cls['10Z2']!.toString(), subjectId: math.toString(), teacherId: tH.id.toString(), periodsPerWeek: 3 })
      .expect(409);
    await principal.post('/academic/classes').send({ name: '10Z9', gradeLevel: 10, schoolYearId: yearA.id.toString() }).expect(409);
    await principal.put(`/scores/locks/${yearA.sems[0]}`).send({ locked: false }).expect(409);
    // Đổi năm hiện hành bằng tay khi năm hiện hành đã có lớp: phải dùng trình hướng dẫn.
    const manual = await admin.patch(`/academic/school-years/${seedYearId}`).send({ isCurrent: true }).expect(409);
    expect(manual.body.message).toMatch(/Kết thúc năm học/);

    const ctx = (await principal.get(`/scores/context?schoolYearId=${yearA.id}`).expect(200)).body as ScoreContextDto;
    expect(ctx).toMatchObject({ schoolYearName: YEAR_A, yearClosed: true });
    expect(ctx.years.map((y) => y.name)).toEqual(expect.arrayContaining([YEAR_A, YEAR_B]));
    const sheet = (await principal.get(`/scores/assessments/${grad12Assessment}/classes/${cls['12Z1']}`).expect(200)).body as ScoreSheetDto;
    expect(sheet).toMatchObject({ yearClosed: true, canEdit: false, canPublish: false, canExempt: false });
    expect(sheet.rows.find((r) => r.studentId === st.grad.id.toString())).toMatchObject({ value: '9', mark: null });
    expect(sheet.counts.students).toBe(1);
    const term = (await principal.get(`/term-results/classes/${cls['12Z1']}`).expect(200)).body as ClassTermResultsDto;
    expect(term).toMatchObject({ yearClosed: true, canFinalize: false, canPublish: false });
    expect(term.rows.find((r) => r.studentId === st.grad.id.toString())).toMatchObject({ outcome: 'HOAN_THANH', mark: null });
    const students = (await principal.get(`/academic/classes/${cls['12Z1']}/students`).expect(200)).body as { userId: string }[];
    expect(students.map((s) => s.userId)).toEqual([st.grad.id.toString()]);
  });

  it('kết quả sau hè của năm liền trước vẫn nhập được; xếp lớp cho em chờ', async () => {
    await principal
      .put(`/term-results/students/${st.retest.id}/summer`)
      .send({ retest: [{ subjectId: math.toString(), value: '7' }], summer: null })
      .expect(200);
    const pending = (await principal.get('/rollover/pending').expect(200)).body as RolloverPendingDto;
    expect(pending).toMatchObject({ fromYearName: YEAR_A, toYearName: YEAR_B });
    expect(pending.students.map((s) => s.studentId)).toEqual([st.retest.id.toString()]);
    expect(pending.students[0]!.outcome).not.toBe('KIEM_TRA_LAI');
    const b12 = pending.classes.find((c) => c.name === '12Z1')!;
    await principal.post('/rollover/pending/place').send({ items: [{ studentId: st.retest.id.toString(), action: 'GRADUATE', classId: null, note: null }] }).expect(400);
    const placed = (await principal.post('/rollover/pending/place').send({ items: [{ studentId: st.retest.id.toString(), action: 'CLASS', classId: b12.id, note: null }] }).expect(200)).body;
    expect(placed).toEqual({ placed: 1, graduated: 0 });
    expect(classNameOf((await enrollmentIn(st.retest, (await yearBId())!))?.class)).toBe('12Z1');
    expect(((await principal.get('/rollover/pending').expect(200)).body as RolloverPendingDto).students).toEqual([]);
  });

  it('điều chỉnh điểm năm cũ chỉ khi BGH mở lại cho lớp; giáo viên gửi, BGH duyệt', async () => {
    const body = { assessmentId: pubAssessment.toString(), classId: cls['10Z1']!.toString(), studentId: st.promote.id.toString(), value: '8', reason: 'Chấm nhầm câu 3' };
    const before = await teacher.post('/scores/adjustments').send(body).expect(409);
    expect(before.body.message).toMatch(/chưa được mở lại/);
    const b10 = await prisma.schoolClass.findFirstOrThrow({ where: { schoolYearId: (await yearBId())!, grade: { level: 10 }, section: 'Z1' } });
    await principal.post('/scores/adjustments/reopens').send({ classId: b10.id.toString(), reason: 'Lớp năm hiện hành', days: 3 }).expect(400);
    await principal.post('/scores/adjustments/reopens').send({ classId: cls['10Z1']!.toString(), reason: 'Sửa điểm chấm nhầm', days: 3 }).expect(201);
    expect(((await principal.get('/scores/adjustments/reopens').expect(200)).body as { className: string }[]).map((r) => r.className)).toContain('10Z1');
    const adj = (await teacher.post('/scores/adjustments').send(body).expect(201)).body as { id: string };
    await principal.post(`/scores/adjustments/${adj.id}/approve`).send({}).expect(200);
    const score = await prisma.score.findUniqueOrThrow({ where: { assessmentId_studentId: { assessmentId: pubAssessment, studentId: st.promote.id } } });
    expect(Number(score.value)).toBe(8);
  });

  it('khoá tài khoản em ra trường sau N ngày (mặc định 30)', async () => {
    const service = app.get(RolloverService);
    await service.lockGraduates(new Date());
    expect((await prisma.user.findUniqueOrThrow({ where: { id: st.grad.id } })).status).toBe('ACTIVE');
    // left_at không sớm hơn ngày sau cuối năm A (01/06/2082); 30 ngày sau đó thì khoá.
    expect(await service.lockGraduates(new Date('2082-06-30T12:00:00Z'))).toBe(0);
    expect(await service.lockGraduates(new Date('2082-07-02T12:00:00Z'))).toBeGreaterThanOrEqual(1);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: st.grad.id } })).status).toBe('LOCKED');
  });

  it('hoàn tác trong 24 giờ khi chưa có dữ liệu mới: xoá năm mới, năm cũ hiện hành lại, mở lại tài khoản ra trường', async () => {
    const status = (await principal.get('/rollover/status').expect(200)).body as RolloverStatusDto;
    expect(status.latest).toMatchObject({ canUndo: true });
    await admin.post(`/rollover/${status.latest!.id}/undo`).expect(403);
    const after = (await principal.post(`/rollover/${status.latest!.id}/undo`).expect(200)).body as RolloverStatusDto;
    expect(after.currentYear?.name).toBe(YEAR_A);
    expect(after.latest).toMatchObject({ canUndo: false, undoneAt: expect.any(String) });
    expect(await yearBId()).toBeNull();
    expect((await enrollmentIn(st.grad, yearA.id))?.status).toBe('STUDYING');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: st.grad.id } })).status).toBe('ACTIVE');
    const me = (await (await loginAs(st.promote.email)).get('/academic/me').expect(200)).body as MyAcademicDto;
    expect(me).toMatchObject({ schoolYearName: YEAR_A, className: '10Z1' });
  });

  it('không hoàn tác được sau 24 giờ hoặc khi năm mới đã có dữ liệu mới', async () => {
    const draft = (await principal.get('/rollover/draft').expect(200)).body as RolloverDraftDto;
    const plan = planFrom(draft);
    plan.students = plan.students.map((s) => (s.studentId === st.retest.id.toString() ? { ...s, action: 'PENDING', classKey: null } : s));
    // Duyệt điều chỉnh điểm ở trên đã tính lại bản tổng kết của em từ điểm thật (dữ liệu test không đủ cột) → "chưa đủ dữ liệu":
    // trình hướng dẫn chặn cho tới khi BGH ghi lý do bỏ qua.
    const blockedRun = await principal.post('/rollover').send(plan).expect(400);
    expect(blockedRun.body.message).toMatch(/chưa đủ dữ liệu/);
    plan.skips = [...skips, { key: 'INCOMPLETE_RESULTS', reason: 'Dữ liệu thử của test' }];
    const status = (await principal.post('/rollover').send(plan).expect(201)).body as RolloverStatusDto;
    const id = BigInt(status.latest!.id);

    await prisma.yearRollover.update({ where: { id }, data: { performedAt: new Date(Date.now() - 25 * 60 * 60 * 1000) } });
    const late = (await principal.get('/rollover/status').expect(200)).body as RolloverStatusDto;
    expect(late.latest).toMatchObject({ canUndo: false, undoBlockers: ['Đã quá 24 giờ kể từ khi chuyển năm học'] });
    await principal.post(`/rollover/${id}/undo`).expect(409);

    await prisma.yearRollover.update({ where: { id }, data: { performedAt: new Date() } });
    const b = (await yearBId())!;
    const sem = await prisma.semester.findFirstOrThrow({ where: { schoolYearId: b, number: 1 } });
    const a = await prisma.assessment.create({
      data: { code: `E35-B-${RUN}`, type: 'GIUA_KY', semesterId: sem.id, subjectId: math, gradeId: (await prisma.grade.findUniqueOrThrow({ where: { level: 11 } })).id, testDate: new Date('2082-10-10T00:00:00Z'), createdBy: principalId },
    });
    const blocked = await principal.post(`/rollover/${id}/undo`).expect(409);
    expect(blocked.body.message).toMatch(/1 đợt thi/);
    const assignment = await prisma.teachingAssignment.findFirstOrThrow({ where: { class: { schoolYearId: b } } });
    await prisma.assessment.delete({ where: { id: a.id } });
    await prisma.teachingAssignment.update({ where: { id: assignment.id }, data: { periodsPerWeek: 2 } });
    const manual = await principal.post(`/rollover/${id}/undo`).expect(409);
    expect(manual.body.message).toMatch(/sửa tay/);
    await prisma.teachingAssignment.update({ where: { id: assignment.id }, data: { periodsPerWeek: assignment.periodsPerWeek } });
    await principal.post(`/rollover/${id}/undo`).expect(200);
  });
});
