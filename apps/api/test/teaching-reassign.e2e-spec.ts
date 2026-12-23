// Bước 36 (T1) – đổi giáo viên giữa năm: tách phân công cả năm theo học kỳ, quyền điểm đúng người đúng kỳ, thời khoá biểu
// đồng bộ (trùng tiết → 409 không đổi gì; tiết bận chỉ cảnh báo), đổi ngay trong học kỳ đang dạy phải xác nhận.
// Dùng năm học của seed; ngày hai học kỳ được đặt tạm quanh hôm nay (HK I đang dạy, HK II chưa bắt đầu) rồi trả lại khi xong.
// Dữ liệu tạo mang hậu tố RUN và được dọn khi xong.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { ReassignTeacherResultDto } from '@pvh/shared';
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
const DAY = 86_400_000;
const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * DAY).toISOString().slice(0, 10);
const HK1_DAY = iso(-10); // ngày kiểm tra trong HK I (đang dạy)
const HK1_DAY2 = iso(-9);
const HK2_DAY = iso(60); // ngày kiểm tra trong HK II (chưa bắt đầu)

type Agent = ReturnType<typeof request.agent>;
type Person = { id: bigint; email: string };

describe('Đổi giáo viên giữa năm (bước 36, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let principal: Agent;
  let principalId: bigint;
  let sem1: { id: bigint };
  let sem2: { id: bigint };
  let savedSems: { id: bigint; startDate: Date; endDate: Date }[] = [];
  let classX: bigint;
  let classY: bigint;
  let subject: bigint;
  let tA: Person;
  let tB: Person;
  let tC: Person;
  let student: Person;
  let assignmentId: bigint;
  let ttHk1: bigint;
  let ttHk2: bigint;
  const userIds: bigint[] = [];

  async function loginAs(email: string): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier: email, password: PASSWORD }).expect(200);
    return agent;
  }

  async function makeUser(role: 'TEACHER' | 'STUDENT', code: string): Promise<Person> {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e36.${code.toLowerCase()}@pvh.edu.vn`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: `${role === 'TEACHER' ? 'GV' : 'HS'} ${code}`,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER' ? { teacherProfile: { create: { teacherCode: code } } } : { studentProfile: { create: { studentCode: code } } }),
      },
    });
    userIds.push(user.id);
    return { id: user.id, email };
  }

  const tx = (agent: Agent, semesterId: bigint, testDate: string) =>
    agent.post('/scores/assessments').send({ type: 'THUONG_XUYEN', semesterId: semesterId.toString(), subjectId: subject.toString(), classId: classX.toString(), testDate });

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    principal = await loginAs(PRINCIPAL);
    principalId = BigInt((await principal.get('/auth/me').expect(200)).body.id);
    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true }, include: { semesters: { orderBy: { number: 'asc' } } } });
    [sem1, sem2] = [year.semesters[0]!, year.semesters[1]!];
    savedSems = year.semesters.map((x) => ({ id: x.id, startDate: x.startDate, endDate: x.endDate }));
    await prisma.semester.update({ where: { id: sem1.id }, data: { startDate: new Date(`${iso(-30)}T00:00:00Z`), endDate: new Date(`${iso(30)}T00:00:00Z`) } });
    await prisma.semester.update({ where: { id: sem2.id }, data: { startDate: new Date(`${iso(31)}T00:00:00Z`), endDate: new Date(`${iso(120)}T00:00:00Z`) } });
    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: 11 } });
    classX = (await prisma.schoolClass.create({ data: { section: `R${RUN}`, gradeId: grade.id, schoolYearId: year.id } })).id;
    classY = (await prisma.schoolClass.create({ data: { section: `S${RUN}`, gradeId: grade.id, schoolYearId: year.id } })).id;
    subject = (await prisma.subject.create({ data: { code: `R${RUN}`, name: `Môn đổi GV ${RUN}` } })).id;
    tA = await makeUser('TEACHER', `GVA${RUN}`);
    tB = await makeUser('TEACHER', `GVB${RUN}`);
    tC = await makeUser('TEACHER', `GVC${RUN}`);
    student = await makeUser('STUDENT', `HSR${RUN}`);
    await prisma.classEnrollment.create({ data: { studentId: student.id, classId: classX } });

    assignmentId = (await prisma.teachingAssignment.create({ data: { classId: classX, subjectId: subject, teacherId: tA.id, periodsPerWeek: 2 } })).id;
    // Phân công lớp Y của giáo viên B: tiết trùng giờ ở HK II (thứ Ba tiết 1).
    const other = await prisma.teachingAssignment.create({ data: { classId: classY, subjectId: subject, teacherId: tB.id, periodsPerWeek: 2 } });
    ttHk1 = (await prisma.timetable.create({ data: { semesterId: sem1.id, name: `TKB HK1 ${RUN}`, createdBy: principalId } })).id;
    ttHk2 = (await prisma.timetable.create({ data: { semesterId: sem2.id, name: `TKB HK2 ${RUN}`, createdBy: principalId } })).id;
    await prisma.timetableSlot.createMany({
      data: [
        { timetableId: ttHk1, day: 2, period: 1, classId: classX, assignmentId, teacherId: tA.id },
        { timetableId: ttHk2, day: 2, period: 1, classId: classX, assignmentId, teacherId: tA.id },
        { timetableId: ttHk2, day: 2, period: 1, classId: classY, assignmentId: other.id, teacherId: tB.id },
      ],
    });
  });

  afterAll(async () => {
    const aIds = (await prisma.assessment.findMany({ where: { subjectId: subject }, select: { id: true } })).map((a) => a.id);
    await prisma.scoreAdjustment.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.$transaction([
      prisma.$executeRawUnsafe(`SET LOCAL pvh.allow_score_history_purge = 'on'`),
      prisma.scoreHistory.deleteMany({ where: { assessmentId: { in: aIds } } }),
    ]);
    await prisma.score.deleteMany({ where: { assessmentId: { in: aIds } } });
    await prisma.assessment.deleteMany({ where: { id: { in: aIds } } });
    await prisma.timetable.deleteMany({ where: { id: { in: [ttHk1, ttHk2] } } });
    await prisma.teachingAssignment.deleteMany({ where: { subjectId: subject } });
    await prisma.teacherUnavailability.deleteMany({ where: { teacherId: { in: userIds } } });
    await prisma.classEnrollment.deleteMany({ where: { classId: { in: [classX, classY] } } });
    await prisma.notification.deleteMany({ where: { userId: { in: userIds } } });
    await prisma.auditLog.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { action: 'teaching.reassign', createdAt: { gte: startedAt } }] } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.schoolClass.deleteMany({ where: { id: { in: [classX, classY] } } });
    await prisma.subject.deleteMany({ where: { id: subject } });
    for (const x of savedSems) await prisma.semester.update({ where: { id: x.id }, data: { startDate: x.startDate, endDate: x.endDate } });
    await app.close();
  });

  it('trùng tiết của giáo viên mới trong cùng phiên bản → 409 liệt kê thứ/tiết/lớp, không đổi gì', async () => {
    const res = await principal
      .post(`/teaching/assignments/${assignmentId}/reassign`)
      .send({ teacherId: tB.id.toString(), fromSemesterId: sem2.id.toString(), reason: 'Cô A nghỉ sinh' })
      .expect(409);
    expect(res.body.message).toMatch(new RegExp(`Thứ Ba tiết 1 lớp 11S${RUN}`));
    expect(await prisma.teachingAssignment.count({ where: { classId: classX, subjectId: subject } })).toBe(1);
    expect((await prisma.teachingAssignment.findUniqueOrThrow({ where: { id: assignmentId } })).semesterId).toBeNull();
  });

  it('tách phân công cả năm theo học kỳ: HK I giữ giáo viên cũ, HK II giáo viên mới; thời khoá biểu HK II chuyển; tiết bận chỉ cảnh báo', async () => {
    await prisma.timetableSlot.deleteMany({ where: { timetableId: ttHk2, classId: classY } });
    await prisma.teacherUnavailability.create({ data: { teacherId: tB.id, day: 2, period: 1, note: 'Họp tổ' } });
    // Đề nghị điều chỉnh của giáo viên cũ đang chờ (HK I): vẫn còn sau khi đổi, BGH xử lý bình thường.
    const teacherA = await loginAs(tA.email);
    const hk1 = (await tx(teacherA, sem1.id, HK1_DAY).expect(201)).body as { id: string };
    await prisma.score.create({ data: { assessmentId: BigInt(hk1.id), studentId: student.id, classId: classX, value: 6, enteredBy: tA.id } });
    const adj = await prisma.scoreAdjustment.create({
      data: { assessmentId: BigInt(hk1.id), studentId: student.id, classId: classX, oldValue: 6, oldStatus: 'GRADED', newValue: 7, newStatus: 'GRADED', reason: 'Chấm nhầm', requestedBy: tA.id },
    });

    const res = (await principal
      .post(`/teaching/assignments/${assignmentId}/reassign`)
      .send({ teacherId: tB.id.toString(), fromSemesterId: sem2.id.toString(), reason: 'Cô A nghỉ sinh từ HK II' })
      .expect(200)).body as ReassignTeacherResultDto;
    expect(res.assignments.map((a) => [a.semesterId, a.teacherId])).toEqual([
      [sem1.id.toString(), tA.id.toString()],
      [sem2.id.toString(), tB.id.toString()],
    ]);
    expect(res).toMatchObject({ movedSlots: 1, pendingAdjustments: 1 });
    expect(res.unavailableWarnings).toEqual(['Thứ Ba tiết 1 (Họp tổ)']);
    const slot1 = await prisma.timetableSlot.findFirstOrThrow({ where: { timetableId: ttHk1, classId: classX } });
    const slot2 = await prisma.timetableSlot.findFirstOrThrow({ where: { timetableId: ttHk2, classId: classX } });
    expect(slot1).toMatchObject({ teacherId: tA.id, assignmentId });
    expect(slot2.teacherId).toBe(tB.id);
    expect(slot2.assignmentId.toString()).toBe(res.assignments[1]!.id);
    expect(await prisma.notification.count({ where: { userId: { in: [tA.id, tB.id] }, title: 'Thay đổi phân công giảng dạy', channel: 'web' } })).toBe(2);
    const audit = await prisma.auditLog.findFirstOrThrow({ where: { action: 'teaching.reassign', createdAt: { gte: startedAt } } });
    expect(JSON.stringify(audit.payload)).toContain('Cô A nghỉ sinh từ HK II');

    // Quyền điểm đúng người đúng kỳ.
    const teacherB = await loginAs(tB.email);
    await tx(teacherA, sem1.id, HK1_DAY2).expect(201);
    await tx(teacherA, sem2.id, HK2_DAY).expect(403);
    await tx(teacherB, sem2.id, HK2_DAY).expect(201);
    await tx(teacherB, sem1.id, HK1_DAY2).expect(403);
    await teacherA.get(`/scores/assessments/${hk1.id}/classes/${classX}`).expect(200);
    await teacherB.get(`/scores/assessments/${hk1.id}/classes/${classX}`).expect(403);
    // Đề nghị của giáo viên cũ: BGH vẫn từ chối/duyệt bình thường.
    await principal.post(`/scores/adjustments/${adj.id}/reject`).send({ note: 'Không đủ căn cứ' }).expect(200);
    // Sổ điểm hiện tên giáo viên theo học kỳ.
    const gb1 = (await principal.get(`/scores/gradebook?classId=${classX}&subjectId=${subject}&semesterId=${sem1.id}`).expect(200)).body;
    const gb2 = (await principal.get(`/scores/gradebook?classId=${classX}&subjectId=${subject}&semesterId=${sem2.id}`).expect(200)).body;
    expect([gb1.teacherName, gb2.teacherName]).toEqual([`GV GVA${RUN}`, `GV GVB${RUN}`]);
  });

  it('đổi ngay trong học kỳ đang dạy phải xác nhận (giáo viên mới có quyền với điểm đã nhập); học kỳ sai → 400', async () => {
    const body = { teacherId: tC.id.toString(), fromSemesterId: sem1.id.toString(), reason: 'Thầy A nghỉ đột xuất' };
    const warn = await principal.post(`/teaching/assignments/${assignmentId}/reassign`).send(body).expect(409);
    expect(warn.body.message).toMatch(/kể cả điểm đã nhập/);
    await principal.post(`/teaching/assignments/${assignmentId}/reassign`).send({ ...body, fromSemesterId: sem2.id.toString() }).expect(400);
    const done = (await principal.post(`/teaching/assignments/${assignmentId}/reassign`).send({ ...body, confirmSameSemester: true }).expect(200))
      .body as ReassignTeacherResultDto;
    expect(done.assignments.map((a) => a.teacherId)).toEqual([tC.id.toString(), tB.id.toString()]);
    expect((await prisma.timetableSlot.findFirstOrThrow({ where: { timetableId: ttHk1, classId: classX } })).teacherId).toBe(tC.id);
    await principal.post(`/teaching/assignments/${assignmentId}/reassign`).send({ ...body, confirmSameSemester: true }).expect(400); // trùng giáo viên hiện tại
  });
});
