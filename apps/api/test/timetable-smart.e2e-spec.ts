// Bước 40 – thời khoá biểu thông minh: gợi ý xếp lịch (hàng đợi `timetable`, worker_threads), khoá ô, giáo viên nghỉ, dạy
// thay theo ngày, tool Trợ lý AI và bước kế hoạch dạy thay. Dùng một năm học tạm (2093-2094) có học kỳ bao trùm hôm nay để
// không đụng dữ liệu thật; dọn sạch khi xong. Không gọi Claude thật (tool gọi thẳng như mô hình sẽ gọi).
import type { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { AbsentLessonDto, AgentActionDto, TimetableSlotDto, TimetableSubstitutionDto, TimetableSuggestionDto, TimetableVersionDto, WeekViewDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AppModule } from './../src/app.module.js';
import { AGENT_TOOL_PROVIDERS, type AgentContext, type AgentTool, type AgentToolProvider } from './../src/features/agent/agent-tool.js';
import { withAudit } from './../src/features/agent/with-audit.js';
import { AuditLogService } from './../src/features/audit-log/audit-log.service.js';
import { AgentService } from './../src/features/agent/agent.service.js';
import { AgentActionsService } from './../src/features/agent-actions/agent-actions.service.js';
import { assignmentCovers } from './../src/features/scores/score-rules.js';
import { addDays, isoDay, vnToday } from './../src/features/timetable/timetable-dates.js';
import { UsersService } from './../src/features/users/users.service.js';
import { hashPassword } from './../src/features/auth/password.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { hasLogin, newLogin } from '../src/features/users/user-emails.js';
import { loadFixed, loadSlots } from '../src/features/timetable/slots.js';

const PASSWORD = 'Pvh@2026';
const YEAR = '2093-2094';
const RUN = String(Date.now()).slice(-6);
const tag = (s: string) => `${s}${RUN}`;
const TODAY = vnToday();
// Thứ Tư sắp tới (sau hôm nay): ngày nghỉ của thầy T1 trong test.
const nextDow = (dow: number, from = TODAY) => {
  let d = addDays(from, 1);
  while (isoDay(d) !== dow) d = addDays(d, 1);
  return d;
};
const D = nextDow(3);
const ROOM_KIND = tag('Tin-');

type Agent = ReturnType<typeof request.agent>;
type ToolResult = { content: { text: string }[]; isError?: boolean };

describe('Thời khoá biểu thông minh (bước 40, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: Agent;
  let principal: Agent;
  let yearId: string;
  let sem: string;
  let deptId: bigint;
  const cls: Record<'A' | 'B', { id: string; name: string }> = {} as never;
  const subj: Record<'S1' | 'S2' | 'TIN' | 'TD', { id: string }> = {} as never;
  const t: Record<'t1' | 't2' | 't3' | 't4' | 't5' | 't6', { id: string; email: string; name: string }> = {} as never;
  let student: { id: string; email: string };
  const asg: Record<string, string> = {};
  const userIds: bigint[] = [];
  let published: TimetableVersionDto;

  async function loginAs(identifier: string): Promise<Agent> {
    const a = request.agent(app.getHttpServer());
    await a.post('/auth/login').send({ identifier, password: PASSWORD }).expect(200);
    return a;
  }

  async function makeUser(code: string, role: 'TEACHER' | 'STUDENT') {
    const r = await prisma.role.findUniqueOrThrow({ where: { code: role } });
    const email = `e40.${code.toLowerCase()}@pvh.edu.vn`;
    const user = await prisma.user.create({
      data: {
        emails: newLogin(email),
        fullName: `Người ${code}`,
        passwordHash: await hashPassword(PASSWORD),
        roles: { create: { roleId: r.id } },
        ...(role === 'TEACHER' ? { teacherProfile: { create: { teacherCode: code } } } : { studentProfile: { create: { studentCode: code } } }),
      },
    });
    userIds.push(user.id);
    return { id: user.id.toString(), email, name: user.fullName };
  }

  async function waitDone(id: string): Promise<TimetableSuggestionDto> {
    for (let i = 0; i < 200; i++) {
      const s = (await principal.get(`/timetable/suggestions/${id}`).expect(200)).body as TimetableSuggestionDto;
      if (!['QUEUED', 'RUNNING'].includes(s.status)) return s;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error('Gợi ý xếp lịch không xong');
  }

  const WEIGHTS = { gaps: 3, maxPerDay: 5, sameDay: 3, double: 3, balance: 1 };
  const suggest = (extra: Record<string, unknown> = {}) =>
    principal.post('/timetable/suggestions').send({ semesterId: sem, weights: WEIGHTS, maxSameSubjectPerDay: 2, timeLimitSec: 5, ...extra });
  const slotsOf = async (versionId: string) => (await principal.get(`/timetable/versions/${versionId}/slots`).expect(200)).body as TimetableSlotDto[];

  async function callTool(email: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const user = (await app.get(UsersService).findAuthUserByEmail(email))!;
    const ctx: AgentContext = { user, channel: 'web', pendingActions: [], usedMediaIds: [] };
    const tool = (await app.get(AgentService).buildTools(ctx)).find((x) => x.name === name) as AgentTool;
    const out = (await tool.handler(args, {})) as ToolResult;
    return Object.assign(out, { ctx });
  }
  // Bước 47: người thiếu quyền không được ĐƯA tool (lớp 2); gọi thẳng tool của provider (bọc audit như thật) để kiểm
  // service vẫn từ chối (lớp 3).
  async function callUnoffered(email: string, name: string, args: Record<string, unknown>): Promise<ToolResult> {
    const user = (await app.get(UsersService).findAuthUserByEmail(email))!;
    const ctx: AgentContext = { user, channel: 'web', pendingActions: [], usedMediaIds: [] };
    expect((await app.get(AgentService).buildTools(ctx)).map((x) => x.name)).not.toContain(name);
    const raw = app.get<AgentToolProvider[]>(AGENT_TOOL_PROVIDERS, { strict: false }).flatMap((p) => p.buildTools(ctx)).find((x) => x.name === name)!;
    return (await withAudit(raw, ctx, app.get(AuditLogService)).handler(args, {})) as ToolResult;
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    admin = await loginAs('admin@pvh.edu.vn');
    principal = await loginAs('bgh@pvh.edu.vn');

    const year = (await admin.post('/academic/school-years').send({ name: YEAR, startDate: '2026-01-01', endDate: '2100-12-31' }).expect(201)).body;
    yearId = year.id;
    sem = (await admin.post('/academic/semesters').send({ schoolYearId: yearId, number: 1, startDate: '2026-01-01', endDate: '2099-12-30' }).expect(201)).body.id;
    await admin.post('/academic/semesters').send({ schoolYearId: yearId, number: 2, startDate: '2099-12-31', endDate: '2100-12-31' }).expect(201);
    cls.A = (await admin.post('/academic/classes').send({ name: tag('10SA'), gradeLevel: 10, schoolYearId: yearId }).expect(201)).body;
    cls.B = (await admin.post('/academic/classes').send({ name: tag('10SB'), gradeLevel: 10, schoolYearId: yearId }).expect(201)).body;
    await admin.post('/academic/rooms').send({ name: tag('Phòng Tin '), kind: ROOM_KIND }).expect(201);
    // Loại phòng của môn phải là loại phòng đang có.
    await admin.post('/academic/subjects').send({ code: tag('X'), name: 'x', roomKind: 'Tin hoc lạ' }).expect(400);
    subj.S1 = (await admin.post('/academic/subjects').send({ code: tag('S1'), name: `Toán ${RUN}` }).expect(201)).body;
    subj.S2 = (await admin.post('/academic/subjects').send({ code: tag('S2'), name: `Văn ${RUN}` }).expect(201)).body;
    subj.TIN = (await admin.post('/academic/subjects').send({ code: tag('TI'), name: `Tin ${RUN}`, roomKind: ROOM_KIND }).expect(201)).body;
    subj.TD = (await admin.post('/academic/subjects').send({ code: tag('TD'), name: `Thể dục ${RUN}`, prefersDouble: true }).expect(201)).body;
    for (const k of ['t1', 't2', 't3', 't4', 't5', 't6'] as const) t[k] = await makeUser(tag(`E40${k}`), 'TEACHER');
    student = await makeUser(tag('E40S'), 'STUDENT');
    await prisma.classEnrollment.create({ data: { studentId: BigInt(student.id), classId: BigInt(cls.A.id) } });
    deptId = (await prisma.department.create({ data: { name: tag('Tổ Toán ') } })).id;
    for (const k of ['t1', 't6'] as const) await prisma.teacherProfile.update({ where: { userId: BigInt(t[k].id) }, data: { departmentId: deptId } });

    const assign = async (c: string, s: string, teacher: string, periodsPerWeek: number) =>
      ((await principal.post('/teaching/assignments').send({ classId: c, subjectId: s, teacherId: teacher, periodsPerWeek }).expect(201)).body as { id: string }).id;
    asg.A1 = await assign(cls.A.id, subj.S1.id, t.t1.id, 3);
    asg.B1 = await assign(cls.B.id, subj.S1.id, t.t1.id, 3);
    asg.A2 = await assign(cls.A.id, subj.S2.id, t.t2.id, 2);
    asg.B2 = await assign(cls.B.id, subj.S2.id, t.t2.id, 2);
    asg.ATIN = await assign(cls.A.id, subj.TIN.id, t.t3.id, 2);
    asg.BTIN = await assign(cls.B.id, subj.TIN.id, t.t3.id, 2);
    asg.ATD = await assign(cls.A.id, subj.TD.id, t.t4.id, 2);
    asg.BTD = await assign(cls.B.id, subj.TD.id, t.t4.id, 2);
  }, 60_000);

  afterAll(async () => {
    try {
      const classIds = [BigInt(cls.A.id), BigInt(cls.B.id)];
      await prisma.timetableSubstitution.deleteMany({ where: { classId: { in: classIds } } });
      await prisma.classDayNotice.deleteMany({ where: { classId: { in: classIds } } });
      await prisma.teacherAbsence.deleteMany({ where: { teacherId: { in: userIds } } });
      await prisma.timetableSuggestion.deleteMany({ where: { semester: { schoolYear: { name: YEAR } } } });
      await prisma.agentAction.deleteMany({ where: { user: { emails: hasLogin('bgh@pvh.edu.vn') }, createdAt: { gte: new Date(Date.now() - 3600_000) }, toolName: 'propose_plan' } });
      await prisma.notification.deleteMany({ where: { OR: [{ userId: { in: userIds } }, { title: { in: ['Gợi ý xếp lịch đã xong', 'Dạy thay bị ảnh hưởng bởi thời khoá biểu mới'] } }] } });
      await prisma.timetableSlot.deleteMany({ where: { classId: { in: classIds } } });
      await prisma.timetable.deleteMany({ where: { semester: { schoolYear: { name: YEAR } } } });
      await prisma.teacherUnavailability.deleteMany({ where: { teacherId: { in: userIds } } });
      await prisma.teachingAssignment.deleteMany({ where: { classId: { in: classIds } } });
      await prisma.classEnrollment.deleteMany({ where: { classId: { in: classIds } } });
      await prisma.schoolClass.deleteMany({ where: { id: { in: classIds } } });
      await prisma.schoolYear.deleteMany({ where: { name: YEAR } });
      await prisma.subject.deleteMany({ where: { code: { endsWith: RUN } } });
      await prisma.room.deleteMany({ where: { roomKind: { name: ROOM_KIND } } });
      await prisma.auditLog.deleteMany({ where: { userId: { in: userIds } } });
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
      await prisma.department.delete({ where: { id: deptId } });
    } finally {
      await app.close();
    }
  });

  describe('gợi ý xếp lịch', () => {
    it('chỉ BGH chạy được; bản nháp mới thoả ràng buộc cứng, giữ ô khoá; một học kỳ chỉ một lần đang chạy; bản đã công bố không đổi', async () => {
      const teacher = await loginAs(t.t1.email);
      await teacher.post('/timetable/suggestions').send({ semesterId: sem, weights: WEIGHTS }).expect(403);

      // Bản nháp gốc: khoá hai ô để thứ Tư tiết 2 thầy T1 dạy lớp A, cô T2 dạy lớp B (dùng cho phần dạy thay).
      const base = (await principal.post('/timetable/versions').send({ semesterId: sem, name: tag('Gốc') }).expect(201)).body as TimetableVersionDto;
      const p1 = (await principal.post(`/timetable/versions/${base.id}/slots`).send({ assignmentId: asg.A1, day: 3, period: 2 }).expect(201)).body as TimetableSlotDto;
      const p2 = (await principal.post(`/timetable/versions/${base.id}/slots`).send({ assignmentId: asg.B2, day: 3, period: 2 }).expect(201)).body as TimetableSlotDto;
      // Cô T2 dạy lớp A tiết 3, 4 thứ Tư (cho phần tiết trống).
      await principal.post(`/timetable/versions/${base.id}/slots`).send({ assignmentId: asg.A2, day: 3, period: 3 }).expect(201);
      await principal.post(`/timetable/versions/${base.id}/slots`).send({ assignmentId: asg.A2, day: 3, period: 4 }).expect(201);
      await principal.post(`/timetable/versions/${base.id}/slots`).send({ assignmentId: asg.B1, day: 5, period: 5 }).expect(201); // không khoá → bị xếp lại
      await principal.post(`/timetable/versions/${base.id}/lock-all`).send({ locked: true }).expect(200);
      await principal.patch(`/timetable/slots/${(await slotsOf(base.id)).find((s) => s.day === 5)!.id}/lock`).send({ locked: false }).expect(200);
      expect((await slotsOf(base.id)).filter((s) => s.locked)).toHaveLength(4);

      const started = (await suggest({ baseVersionId: base.id }).expect(201)).body as TimetableSuggestionDto;
      expect(['QUEUED', 'RUNNING']).toContain(started.status);
      expect((await suggest().expect(409)).body.message).toMatch(/đang có một lần gợi ý/);
      const done = await waitDone(started.id);
      expect(done).toMatchObject({ status: 'DONE', unplaced: [], placedPeriods: 18, totalPeriods: 18, lockedPeriods: 4 });
      expect(done.resultVersionId).not.toBe(base.id);

      const slots = await slotsOf(done.resultVersionId!);
      expect(slots).toHaveLength(18);
      const version = (await principal.get('/timetable/versions').expect(200)).body.find((v: TimetableVersionDto) => v.id === done.resultVersionId);
      expect(version.status).toBe('DRAFT');
      // Ô khoá giữ nguyên chỗ và vẫn khoá; ô không khoá được xếp lại.
      for (const p of [p1, p2]) expect(slots).toContainEqual(expect.objectContaining({ assignmentId: p.assignmentId, day: 3, period: 2, locked: true }));
      // Ràng buộc cứng: không trùng giáo viên/lớp, Tin có phòng đúng loại, Thể dục xếp tiết đôi, không vào tiết cố định.
      const key = (s: TimetableSlotDto, by: 'teacherId' | 'classId') => `${s[by]}:${s.day}:${s.period}`;
      expect(new Set(slots.map((s) => key(s, 'teacherId'))).size).toBe(18);
      expect(new Set(slots.map((s) => key(s, 'classId'))).size).toBe(18);
      expect(slots.filter((s) => s.subjectId === subj.TIN.id).every((s) => s.roomName?.startsWith('Phòng Tin'))).toBe(true);
      for (const a of [asg.ATD, asg.BTD]) {
        const td = slots.filter((s) => s.assignmentId === a).sort((x, y) => x.period - y.period);
        expect(td[0].day).toBe(td[1].day);
        expect(td[1].period - td[0].period).toBe(1);
      }
      const fixed = await loadFixed(prisma);
      expect(slots.some((s) => fixed.some((f) => f.day === s.day && f.period === s.period && (f.gradeLevel === null || f.gradeLevel === 10)))).toBe(false);
      expect((await prisma.notification.findFirst({ where: { title: 'Gợi ý xếp lịch đã xong' }, orderBy: { id: 'desc' } }))?.body).toMatch(/18\/18 tiết/);

      // Công bố bản gợi ý (bằng tay), rồi chạy lại: bản đã công bố không đổi.
      published = (await principal.post(`/timetable/versions/${done.resultVersionId}/publish`).send({ effectiveDate: TODAY }).expect(200)).body;
      const before = JSON.stringify(await slotsOf(published.id));
      const retry = (await principal.post(`/timetable/suggestions/${done.id}/retry`).expect(201)).body as TimetableSuggestionDto;
      expect(retry.seed).not.toBe(done.seed);
      expect((await waitDone(retry.id)).status).toBe('DONE');
      expect(JSON.stringify(await slotsOf(published.id))).toBe(before);
    }, 90_000);

    it('huỷ khi đang chạy; tiết bận đã khai là ràng buộc cứng và lý do nêu rõ; tool giải thích đọc lần gần nhất', async () => {
      const running = (await suggest().expect(201)).body as TimetableSuggestionDto;
      const cancelled = (await principal.post(`/timetable/suggestions/${running.id}/cancel`).expect(200)).body as TimetableSuggestionDto;
      expect(cancelled.status).toBe('CANCELLED');
      await new Promise((r) => setTimeout(r, 500));
      expect(((await principal.get(`/timetable/suggestions/${running.id}`).expect(200)).body as TimetableSuggestionDto).resultVersionId).toBeNull();
      await principal.post(`/timetable/suggestions/${running.id}/cancel`).expect(409);

      // Thầy T1 khai bận gần hết tuần: chỉ còn ít ô cho 6 tiết.
      const frame = (await principal.get('/timetable/frame').expect(200)).body as { days: number[]; periods: { no: number }[] };
      const cells = frame.days.flatMap((day) => frame.periods.map((p) => ({ day, period: p.no })));
      await prisma.teacherUnavailability.createMany({ data: cells.slice(0, cells.length - 4).map((c) => ({ teacherId: BigInt(t.t1.id), ...c })) });
      const s = await waitDone(((await suggest().expect(201)).body as TimetableSuggestionDto).id);
      await prisma.teacherUnavailability.deleteMany({ where: { teacherId: BigInt(t.t1.id) } });
      expect(s.status).toBe('DONE');
      const t1Gap = s.unplaced.find((u) => u.teacherName === t.t1.name)!;
      expect(t1Gap.reasons[0]).toMatch(new RegExp(`^${t.t1.name} đã khai bận \\d+ tiết, chỉ còn \\d+ ô trống cho 6 tiết cần dạy$`));

      const explained = JSON.parse((await callTool('bgh@pvh.edu.vn', 'explain_timetable_gaps', { semesterId: sem })).content[0].text);
      expect(explained).toMatchObject({ found: true, status: 'DONE', placedPeriods: s.placedPeriods });
      expect(explained.unplaced[0].reasons[0]).toMatch(/đã khai bận/);
      expect((await callUnoffered(t.t1.email, 'explain_timetable_gaps', {})).isError).toBe(true);
    }, 90_000);
  });

  describe('dạy thay theo ngày', () => {
    const lessonsOn = async (teacherId: string, date: string) =>
      (await principal.get(`/timetable/absences/lessons?teacherId=${teacherId}&from=${date}&to=${date}`).expect(200)).body as AbsentLessonDto[];
    const subA = (substituteTeacherId: string | null, period = 2, date = D) => ({ date, period, classId: cls.A.id, substituteTeacherId });

    it('người đang nghỉ hay đang dạy không được chọn; tiết của mình đã có người dạy thay thì rảnh, trừ khi đang nghỉ buổi đó', async () => {
      await principal.post('/timetable/absences').send({ teacherId: t.t1.id, fromDate: D, toDate: D, session: 'FULL_DAY', reason: 'Tập huấn' }).expect(201);
      await principal.post('/timetable/absences').send({ teacherId: t.t5.id, fromDate: D, toDate: D }).expect(201);

      // Cô T2 đang dạy lớp B cùng tiết → 409.
      expect((await principal.post('/timetable/substitutions').send({ items: [subA(t.t2.id)] }).expect(409)).body.message).toMatch(/đang dạy lớp/);
      let lesson = (await lessonsOn(t.t1.id, D)).find((l) => l.period === 2 && l.classId === cls.A.id)!;
      const ids = () => lesson.candidates.map((c) => c.teacherId);
      expect(ids()).not.toContain(t.t1.id);
      expect(ids()).not.toContain(t.t2.id);
      expect(ids()).not.toContain(t.t5.id); // đang nghỉ
      // Cùng tổ với thầy T1 đứng đầu.
      expect(lesson.candidates[0]).toMatchObject({ teacherId: t.t6.id, sameDepartment: true });

      // Tiết của cô T2 (lớp B) có thầy T6 dạy thay → cô T2 rảnh tiết đó; thầy T6 thì bận.
      await principal.post('/timetable/substitutions').send({ items: [{ date: D, period: 2, classId: cls.B.id, substituteTeacherId: t.t6.id }] }).expect(201);
      lesson = (await lessonsOn(t.t1.id, D)).find((l) => l.period === 2 && l.classId === cls.A.id)!;
      expect(ids()).toContain(t.t2.id);
      expect(ids()).not.toContain(t.t6.id);
      expect((await principal.post('/timetable/substitutions').send({ items: [subA(t.t6.id)] }).expect(409)).body.message).toMatch(/đang dạy thay lớp/);

      // Nhưng nếu cô T2 nghỉ buổi sáng hôm đó thì không bao giờ được chọn.
      const absence = (await principal.post('/timetable/absences').send({ teacherId: t.t2.id, fromDate: D, toDate: D, session: 'MORNING' }).expect(201)).body;
      lesson = (await lessonsOn(t.t1.id, D)).find((l) => l.period === 2 && l.classId === cls.A.id)!;
      expect(ids()).not.toContain(t.t2.id);
      expect((await principal.post('/timetable/substitutions').send({ items: [subA(t.t2.id)] }).expect(409)).body.message).toMatch(/đang nghỉ buổi sáng/);
      await principal.delete(`/timetable/absences/${absence.id}`).expect(204);

      const created = (await principal.post('/timetable/substitutions').send({ items: [subA(t.t2.id)] }).expect(201)).body as TimetableSubstitutionDto[];
      expect(created[0]).toMatchObject({ originalTeacherId: t.t1.id, substituteTeacherId: t.t2.id, stale: false });
      await principal.post('/timetable/substitutions').send({ items: [subA(t.t3.id)] }).expect(409); // lớp–ngày–tiết đã có
      expect(await prisma.notification.count({ where: { userId: BigInt(t.t2.id), title: 'Lịch dạy thay' } })).toBe(1);
      expect(await prisma.notification.count({ where: { userId: BigInt(t.t1.id), title: 'Tiết của bạn có người dạy thay' } })).toBe(1);
    });

    it('lịch xem theo ngày đúng cho giáo viên gốc, người dạy thay, học sinh; người dạy thay không có quyền điểm lớp đó', async () => {
      const day = (w: WeekViewDto) => w.days.find((x) => x.date === D)!;
      const t1Week = (await principal.get(`/timetable/view/teacher/${t.t1.id}?date=${D}`).expect(200)).body as WeekViewDto;
      expect(day(t1Week).slots.find((s) => s.period === 2)).toMatchObject({ className: cls.A.name, substitution: { kind: 'REPLACED', otherTeacherName: t.t2.name } });
      const t2Week = (await principal.get(`/timetable/view/teacher/${t.t2.id}?date=${D}`).expect(200)).body as WeekViewDto;
      const t2p2 = day(t2Week).slots.filter((s) => s.period === 2);
      expect(t2p2).toContainEqual(expect.objectContaining({ className: cls.A.name, substitution: { kind: 'SUBSTITUTE', otherTeacherName: t.t1.name } }));
      expect(t2p2).toContainEqual(expect.objectContaining({ className: cls.B.name, substitution: { kind: 'REPLACED', otherTeacherName: t.t6.name } }));
      // Lịch lớp (học sinh lớp A xem đúng lịch này): tên người dạy thay.
      const classWeek = (await principal.get(`/timetable/view/class/${cls.A.id}?date=${D}`).expect(200)).body as WeekViewDto;
      expect(day(classWeek).slots.find((s) => s.period === 2)).toMatchObject({ teacherName: t.t2.name, substitution: { kind: 'SUBSTITUTE', otherTeacherName: t.t1.name } });
      // Tuần khác không bị ảnh hưởng (mẫu tuần không đổi).
      const later = (await principal.get(`/timetable/view/teacher/${t.t1.id}?date=${addDays(D, 7)}`).expect(200)).body as WeekViewDto;
      expect(later.days.find((x) => x.date === addDays(D, 7))!.slots.some((s) => s.substitution)).toBe(false);

      // Dạy thay không đổi phân công nên không cấp quyền điểm.
      const assignments = await prisma.teachingAssignment.findMany({ where: { class: { schoolYearId: BigInt(yearId) } } });
      expect(assignments.some((a) => a.teacherId === BigInt(t.t2.id) && a.classId === BigInt(cls.A.id) && a.subjectId === BigInt(subj.S1.id))).toBe(false);
      const scopes = assignments.map((a) => ({ teacherId: a.teacherId.toString(), classId: a.classId.toString(), subjectId: a.subjectId.toString(), schoolYearId: yearId, semesterId: a.semesterId?.toString() ?? null }));
      expect(assignmentCovers(scopes, { teacherId: t.t2.id, classId: cls.A.id, subjectId: subj.S1.id, schoolYearId: yearId, semesterId: sem })).toBe(false);

      // Tool get_timetable của giáo viên trả cả tiết dạy thay.
      const own = JSON.parse((await callTool(t.t2.email, 'get_timetable', { date: D })).content[0].text);
      expect(own.periods.find((p: { class: string }) => p.class === cls.A.name).substitution).toBe(`Dạy thay ${t.t1.name}`);
    });

    it('tiết trống báo học sinh gom một lần mỗi ngày; bù tiết trống báo thêm một lần; huỷ không báo học sinh', async () => {
      const own = (await lessonsOn(t.t2.id, D)).filter((l) => l.classId === cls.A.id && !l.existing);
      expect(own.map((l) => l.period)).toEqual([3, 4]);
      const items = own.map((l) => ({ date: l.date, period: l.period, classId: l.classId, substituteTeacherId: null }));
      const rows = (await principal.post('/timetable/substitutions').send({ items }).expect(201)).body as TimetableSubstitutionDto[];
      const notes = () => prisma.notification.findMany({ where: { userId: BigInt(student.id) }, orderBy: { id: 'asc' } });
      expect((await notes()).map((n) => n.title)).toEqual(['Tiết trống của lớp']);
      for (const r of rows) expect((await notes())[0].body).toContain(`tiết ${r.period} (`);
      // Thêm một tiết trống nữa cùng ngày: không gửi thêm (tối đa một thông báo mỗi ngày).
      const third = (await lessonsOn(t.t4.id, D)).find((l) => l.classId === cls.A.id && !l.existing);
      if (third) {
        await principal.post('/timetable/substitutions').send({ items: [{ date: D, period: third.period, classId: cls.A.id, substituteTeacherId: null }] }).expect(201);
      }
      expect(await notes()).toHaveLength(1);
      // Bù tiết trống: báo thêm đúng một lần; huỷ một tiết trống: không báo học sinh.
      const fill = (await lessonsOn(t.t2.id, D)).find((l) => l.period === rows[0].period)!.candidates[0]!;
      await principal.patch(`/timetable/substitutions/${rows[0].id}`).send({ substituteTeacherId: fill.teacherId }).expect(200);
      expect((await notes()).map((n) => n.title)).toEqual(['Tiết trống của lớp', 'Tiết trống đã có giáo viên dạy']);
      if (rows[1]) await principal.delete(`/timetable/substitutions/${rows[1].id}`).expect(204);
      expect(await notes()).toHaveLength(2);
    });

    it('ngày đã qua vẫn ghi để tính công nhưng không báo; thống kê tháng chỉ đếm tiết đã dạy; bản mới làm tiết gốc không còn thì đánh dấu và báo BGH', async () => {
      // Cho bản đã công bố có hiệu lực từ 3 tuần trước để ghi được một ngày đã qua.
      await prisma.timetable.update({ where: { id: BigInt(published.id) }, data: { effectiveDate: new Date(`${addDays(TODAY, -21)}T00:00:00Z`) } });
      const past = addDays(nextDow(3, addDays(TODAY, -14)), 0);
      const before = await prisma.notification.count({ where: { userId: BigInt(t.t6.id) } });
      await principal.post('/timetable/substitutions').send({ items: [subA(t.t6.id, 2, past)] }).expect(201);
      expect(await prisma.notification.count({ where: { userId: BigInt(t.t6.id) } })).toBe(before);
      const stats = (await principal.get(`/timetable/substitutions/stats?month=${past.slice(0, 7)}`).expect(200)).body;
      expect(stats.teachers.find((x: { teacherId: string }) => x.teacherId === t.t6.id)?.count).toBeGreaterThanOrEqual(1);
      // Tiết của ngày D (chưa tới) không được tính công.
      const futureStats = (await principal.get(`/timetable/substitutions/stats?month=${D.slice(0, 7)}`).expect(200)).body;
      expect(futureStats.teachers.find((x: { teacherId: string }) => x.teacherId === t.t2.id)?.count ?? 0).toBe(0);
      const xlsx = await principal.get(`/timetable/substitutions/export?month=${past.slice(0, 7)}`).expect(200);
      expect(xlsx.headers['content-type']).toMatch(/spreadsheet/);

      // Bản mới (hiệu lực từ ngày D) dời tiết thứ Tư tiết 2 của lớp A đi chỗ khác → dạy thay của ngày D không còn khớp.
      const draft = (await principal.post('/timetable/versions').send({ semesterId: sem, name: tag('Mới'), copyFromId: published.id }).expect(201)).body as TimetableVersionDto;
      const moving = (await slotsOf(draft.id)).find((s) => s.classId === cls.A.id && s.day === 3 && s.period === 2)!;
      // Dời sang ô đầu tiên lớp A và thầy T1 cùng trống (server kiểm lại ràng buộc).
      const frame = (await principal.get('/timetable/frame').expect(200)).body as { days: number[]; periods: { no: number }[] };
      const all = await slotsOf(draft.id);
      let moved = false;
      for (const dd of frame.days) {
        for (const pp of frame.periods) {
          if (moved || all.some((x) => x.day === dd && x.period === pp.no && (x.classId === cls.A.id || x.teacherId === t.t1.id))) continue;
          const r = await principal.patch(`/timetable/slots/${moving.id}`).send({ day: dd, period: pp.no, confirmUnavailable: true });
          moved = r.status === 200;
        }
      }
      expect(moved).toBe(true);
      await principal.post(`/timetable/versions/${draft.id}/publish`).send({ effectiveDate: D }).expect(200);
      const list = (await principal.get(`/timetable/substitutions?from=${D}&to=${D}`).expect(200)).body as TimetableSubstitutionDto[];
      expect(list.find((s) => s.classId === cls.A.id && s.period === 2)!.stale).toBe(true);
      const t1Week = (await principal.get(`/timetable/view/teacher/${t.t1.id}?date=${D}`).expect(200)).body as WeekViewDto;
      expect(t1Week.days.find((x) => x.date === D)!.slots.some((s) => s.period === 2 && s.substitution)).toBe(false);
      expect((await prisma.notification.findFirst({ where: { title: 'Dạy thay bị ảnh hưởng bởi thời khoá biểu mới' }, orderBy: { id: 'desc' } }))?.body).toMatch(/tiết dạy thay không còn khớp/);
    });

    it('Trợ lý AI: find_substitutes không trả người bận/đang nghỉ; BGH đề xuất kế hoạch nghỉ + dạy thay, xác nhận một lần; giáo viên không đề xuất được', async () => {
      const day = nextDow(4);
      const tool = await callTool('bgh@pvh.edu.vn', 'find_substitutes', { teacherId: t.t4.id, fromDate: day, toDate: day });
      const found = JSON.parse(tool.content[0].text) as { lessons: { period: number; classId: string; candidates: { teacherId: string; name: string }[] }[] };
      if (found.lessons.length === 0) return; // thầy T4 không có tiết thứ Năm trong bản này
      for (const l of found.lessons) {
        const names = l.candidates.map((c) => c.teacherId);
        expect(names).not.toContain(t.t4.id);
        // Không có người đang dạy tiết đó theo bản đang hiệu lực.
        const busy = (await loadSlots(prisma, BigInt((await slotsOf(published.id))[0]!.timetableId), { day: 4, period: l.period })).map((s) => s.teacherId.toString());
        for (const b of busy) if (b !== t.t4.id) expect(names).not.toContain(b);
        expect(JSON.stringify(l.candidates)).not.toMatch(/email|@pvh/);
      }
      expect((await callUnoffered(t.t1.email, 'find_substitutes', { teacherId: t.t4.id, fromDate: day, toDate: day })).isError).toBe(true);

      const first = found.lessons[0]!;
      const plan = {
        title: 'Thầy T4 tập huấn',
        steps: [
          { kind: 'record_absence', teacherId: t.t4.id, fromDate: day, toDate: day, session: 'FULL_DAY', reason: 'Tập huấn' },
          { kind: 'create_substitution', date: day, period: first.period, classId: first.classId, substituteTeacherId: first.candidates[0]?.teacherId ?? null },
        ],
      };
      // Giáo viên: mọi bước bị bỏ vì thiếu quyền.
      const byTeacher = JSON.parse((await callTool(t.t1.email, 'propose_plan', plan)).content[0].text);
      expect(byTeacher.status).toBe('NOTHING_TO_CONFIRM');
      // Đề xuất người dạy thay chính là người nghỉ trong cùng kế hoạch → bị bỏ ngay.
      const selfPlan = { ...plan, steps: [plan.steps[0], { ...plan.steps[1], substituteTeacherId: t.t4.id }] };
      expect(JSON.parse((await callTool('bgh@pvh.edu.vn', 'propose_plan', selfPlan)).content[0].text).dropped[0].step).toBe(2);

      const res = await callTool('bgh@pvh.edu.vn', 'propose_plan', plan);
      const action = (res as unknown as { ctx: AgentContext }).ctx.pendingActions![0] as AgentActionDto;
      expect(action.steps!.map((s) => s.kind)).toEqual(['record_absence', 'create_substitution']);
      expect(action.steps![0].description).toMatch(new RegExp(`^Ghi ${t.t4.name} nghỉ cả ngày ngày`));
      expect(action.steps![1].description).toMatch(/^Dạy thay Thứ Năm .* tiết \d+ lớp/);
      const user = (await app.get(UsersService).findAuthUserByEmail('bgh@pvh.edu.vn'))!;
      const confirmed = await app.get(AgentActionsService).confirm(user, action.id, 'telegram');
      expect(confirmed.status).toBe('DONE');
      expect(await prisma.teacherAbsence.count({ where: { teacherId: BigInt(t.t4.id), cancelledAt: null } })).toBe(1);
      const sub = await prisma.timetableSubstitution.findFirst({ where: { date: new Date(`${day}T00:00:00Z`), period: first.period, classId: BigInt(first.classId), cancelledAt: null } });
      expect(sub?.subjectId).toBe(BigInt(subj.TD.id)); // môn của thầy T4
      expect(sub?.absenceId).not.toBeNull();
      expect(await prisma.auditLog.count({ where: { action: 'timetable.substitute', channel: 'telegram', userId: BigInt(user.id) } })).toBeGreaterThan(0);
    });
  });
});
