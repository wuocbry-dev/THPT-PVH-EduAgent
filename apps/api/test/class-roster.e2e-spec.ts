// Bước 48 – thêm học sinh theo lớp (BGH + Quản trị), thêm từng em, chủ nhiệm in phiếu cả lớp, Người dùng → Thêm có hồ sơ
// giáo viên, sửa vai trò theo hồ sơ, tài khoản thiếu hồ sơ. Cần PostgreSQL đã migrate + seed và Redis.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { XLSX_MIME, type AccountSlipDto, type RosterConfirmDto, type RosterPreviewDto, type UserDto } from '@pvh/shared';
import cookieParser from 'cookie-parser';
import ExcelJS from 'exceljs';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { UNUSABLE_PASSWORD_HASH } from './../src/features/activation/activation.service.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { resetLimits } from './reset-limits.js';
import { hasLogin, newLogin } from '../src/features/users/user-emails.js';

const PASSWORD = 'Pvh@2026';
const NEW_PASSWORD = 'MatKhau@Moi1';
const ADMIN = 'admin@pvh.edu.vn';
const PRINCIPAL = 'bgh@pvh.edu.vn';

const RUN = String(Date.now()).slice(-7);
const CLASS_A = `10G${RUN}`; // lớp BGH thêm học sinh
const CLASS_B = `10H${RUN}`; // lớp do giáo viên tạo ở trang Người dùng chủ nhiệm
const OLD_CLASS = `10O${RUN}`; // lớp của năm học không hiện hành
const OLD_YEAR = `NAM-${RUN}`;
const code = (s: string) => `C${RUN}${s}`;
const mail = (s: string) => `c48.${s}.${RUN}@pvh.edu.vn`;

type Agent = ReturnType<typeof request.agent>;

async function xlsx(rows: string[][]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Học sinh');
  for (const r of rows) sheet.addRow(r);
  return Buffer.from((await wb.xlsx.writeBuffer()) as ArrayBuffer);
}

describe('Thêm học sinh, giáo viên theo hồ sơ (bước 48, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  let admin: Agent;
  let principal: Agent;
  let classAId: string;
  let classBId: string;
  let oldClassId: string;
  let departmentId: string;
  const started = new Date();

  const http = () => request(app.getHttpServer());

  async function loginAs(identifier: string, password = PASSWORD): Promise<Agent> {
    const agent = request.agent(app.getHttpServer());
    await agent.post('/auth/login').send({ identifier, password }).expect(200);
    return agent;
  }

  const activate = (identifier: string, activationCode: string) =>
    http().post('/auth/activate').send({ identifier, activationCode, newPassword: NEW_PASSWORD });

  const classUpload = (agent: Agent, classId: string, body: Buffer) =>
    agent.post(`/roster/classes/${classId}/import/preview`).set('Content-Type', XLSX_MIME).send(body);

  async function findUser(q: string): Promise<UserDto | undefined> {
    const res = await admin.get('/users').query({ q }).expect(200);
    return (res.body.items as UserDto[])[0];
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    app.use(cookieParser());
    await app.init();
    prisma = app.get(PrismaService);
    admin = await loginAs(ADMIN);
    principal = await loginAs(PRINCIPAL);

    classAId = (await admin.post('/academic/classes').send({ name: CLASS_A, gradeLevel: 10 }).expect(201)).body.id;
    classBId = (await admin.post('/academic/classes').send({ name: CLASS_B, gradeLevel: 10 }).expect(201)).body.id;
    departmentId = (await prisma.department.findFirstOrThrow()).id.toString();
    // Năm học không hiện hành (đã qua) và một lớp của năm đó, tạo thẳng bằng CSDL.
    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: 10 } });
    const year = await prisma.schoolYear.create({
      data: { name: OLD_YEAR, startDate: new Date('2001-09-05'), endDate: new Date('2002-05-31'), isCurrent: false },
    });
    oldClassId = (await prisma.schoolClass.create({ data: { section: OLD_CLASS.slice(2), gradeId: grade.id, schoolYearId: year.id } })).id.toString();
  });

  afterEach(async () => {
    await resetLimits(app, ['activate-ip', 'login']);
  });

  afterAll(async () => {
    const users = await prisma.user.findMany({
      where: {
        OR: [
          { emails: hasLogin({ startsWith: 'c48.', endsWith: `.${RUN}@pvh.edu.vn` }) },
          { studentProfile: { studentCode: { startsWith: `C${RUN}` } } },
          { teacherProfile: { teacherCode: { startsWith: `C${RUN}` } } },
        ],
      },
      select: { id: true },
    });
    const ids = users.map((u) => u.id);
    await prisma.auditLog.deleteMany({
      where: { OR: [{ userId: { in: ids } }, { targetType: 'user', targetId: { in: ids } }] },
    });
    await prisma.auditLog.deleteMany({ where: { action: { startsWith: 'roster.' }, payload: { path: ['params', 'class'], string_contains: RUN } } });
    await prisma.auditLog.deleteMany({ where: { targetType: 'class', targetId: { in: [BigInt(classAId), BigInt(classBId)] } } });
    await prisma.schoolClass.updateMany({ where: { homeroomTeacherId: { in: ids } }, data: { homeroomTeacherId: null } });
    await prisma.user.deleteMany({ where: { id: { in: ids } } });
    await prisma.schoolClass.deleteMany({ where: { section: { in: [CLASS_A, CLASS_B, OLD_CLASS].map((n) => n.slice(2)) } } });
    await prisma.schoolYear.deleteMany({ where: { name: OLD_YEAR } });
    await app.close();
  });

  describe('BGH thêm học sinh vào lớp', () => {
    it('thêm một em: có hồ sơ, xếp đúng lớp, có phiếu, kích hoạt được; mã đã có → 409, không tạo trùng', async () => {
      const slip = (
        await principal
          .post(`/roster/classes/${classAId}/students`)
          .send({ code: code('S1'), fullName: 'Học sinh Một', birthDate: '2010-03-04', gender: 'FEMALE', email: mail('s1') })
          .expect(201)
      ).body as AccountSlipDto;
      expect(slip).toMatchObject({ loginId: code('S1'), className: CLASS_A, email: mail('s1') });
      expect(slip.activationCode).toMatch(/^[A-Z0-9]{5}-[A-Z0-9]{5}$/);

      const profile = await prisma.studentProfile.findUniqueOrThrow({
        where: { studentCode: code('S1') },
        include: { user: { include: { enrollments: true } } },
      });
      expect(profile.gender).toBe('FEMALE');
      expect(profile.user.status).toBe('PENDING');
      expect(profile.user.enrollments.map((e) => e.classId.toString())).toEqual([classAId]);

      const again = await principal
        .post(`/roster/classes/${classBId}/students`)
        .send({ code: code('S1').toLowerCase(), fullName: 'Trùng mã' })
        .expect(409);
      expect(again.body.message).toBe(`Mã đã có: Học sinh Một đang ở lớp ${CLASS_A} – dùng Chuyển lớp`);
      expect(await prisma.studentProfile.count({ where: { studentCode: code('S1') } })).toBe(1);

      await principal.post(`/roster/classes/${classAId}/students`).send({ code: 'x', fullName: 'Mã sai' }).expect(400);
      await activate(code('S1'), slip.activationCode).expect(200);
    });

    it('Excel theo lớp không cần cột Lớp; ghi lớp khác thì lỗi; mã đã có thì bỏ qua kèm lý do; xác nhận tạo đúng lớp', async () => {
      const noClassColumn = await xlsx([
        ['Mã học sinh', 'Họ và tên', 'Ngày sinh', 'Giới tính'],
        [code('S2'), 'Học sinh Hai', '12/05/2010', 'Nam'],
      ]);
      const first = (await classUpload(principal, classAId, noClassColumn).expect(200)).body as RosterPreviewDto;
      expect(first.rows[0]).toMatchObject({ status: 'ok', className: CLASS_A });
      const created = (await principal.post(`/roster/import/${first.previewId}/confirm`).expect(200)).body as RosterConfirmDto;
      expect(created.created).toBe(1);
      expect(created.slips[0]).toMatchObject({ loginId: code('S2'), className: CLASS_A });

      const mixed = await xlsx([
        ['Mã học sinh', 'Họ và tên', 'Lớp'],
        [code('S3'), 'Học sinh Ba', ''],
        [code('S4'), 'Học sinh Bốn', CLASS_A.toLowerCase()],
        [code('S5'), 'Học sinh Năm', CLASS_B],
        [code('S1'), 'Học sinh Một', ''],
      ]);
      const preview = (await classUpload(principal, classAId, mixed).expect(200)).body as RosterPreviewDto;
      expect(preview.rows.map((r) => r.status)).toEqual(['ok', 'ok', 'error', 'skip']);
      expect(preview.rows[2]!.messages).toContain(`Dòng ghi lớp ${CLASS_B}, khác lớp đang thêm (${CLASS_A})`);
      expect(preview.rows[3]!.messages).toEqual([`Mã đã có: Học sinh Một đang ở lớp ${CLASS_A} – dùng Chuyển lớp`]);

      // Người khác (kể cả Quản trị) không xác nhận được bản xem trước của BGH.
      const adminPreview = (await classUpload(admin, classAId, mixed).expect(200)).body as RosterPreviewDto;
      await principal.post(`/roster/import/${adminPreview.previewId}/confirm`).expect(404);

      const done = (await principal.post(`/roster/import/${preview.previewId}/confirm`).expect(200)).body as RosterConfirmDto;
      expect(done.created).toBe(2);
      expect(done.skipped).toBe(2);
      const enrolled = await prisma.classEnrollment.count({
        where: { classId: BigInt(classAId), student: { studentProfile: { studentCode: { in: [code('S3'), code('S4')] } } } },
      });
      expect(enrolled).toBe(2);
      expect(await prisma.studentProfile.count({ where: { studentCode: code('S5') } })).toBe(0);
    });

    it('BGH không nhập cả trường hay giáo viên (403); mẫu học sinh tải được, mẫu giáo viên thì không', async () => {
      const buf = await xlsx([['Mã học sinh', 'Họ và tên', 'Lớp'], [code('X1'), 'Không được', CLASS_A]]);
      await principal.post('/roster/import/student/preview').set('Content-Type', XLSX_MIME).send(buf).expect(403);
      await principal.post('/roster/import/teacher/preview').set('Content-Type', XLSX_MIME).send(buf).expect(403);
      await principal.get('/roster/templates/student').expect(200);
      await principal.get('/roster/templates/teacher').expect(403);
    });

    it('lớp của năm học không hiện hành → 409; bản xem trước bị kiểm lại lớp lúc xác nhận', async () => {
      const buf = await xlsx([['Mã học sinh', 'Họ và tên'], [code('S6'), 'Học sinh Sáu']]);
      const add = await principal.post(`/roster/classes/${oldClassId}/students`).send({ code: code('S6'), fullName: 'Học sinh Sáu' }).expect(409);
      expect(add.body.message).toContain('năm học hiện hành');
      await classUpload(principal, oldClassId, buf).expect(409);
      await principal.post(`/roster/classes/${oldClassId}/activation-codes`).expect(409);

      // Xem trước khi lớp còn ở năm hiện hành, rồi lớp chuyển sang năm cũ trước lúc xác nhận.
      const preview = (await classUpload(principal, classBId, buf).expect(200)).body as RosterPreviewDto;
      const current = await prisma.schoolClass.findUniqueOrThrow({ where: { id: BigInt(classBId) } });
      const old = await prisma.schoolYear.findFirstOrThrow({ where: { name: OLD_YEAR } });
      await prisma.schoolClass.update({ where: { id: current.id }, data: { schoolYearId: old.id } });
      try {
        await principal.post(`/roster/import/${preview.previewId}/confirm`).expect(409);
      } finally {
        await prisma.schoolClass.update({ where: { id: current.id }, data: { schoolYearId: current.schoolYearId } });
      }
      expect(await prisma.studentProfile.count({ where: { studentCode: code('S6') } })).toBe(0);
    });

    it('nhật ký chỉ có mã học sinh, tên lớp, số lượng: không họ tên, ngày sinh, email', async () => {
      const logs = await prisma.auditLog.findMany({
        where: { action: { in: ['roster.add_student', 'roster.import', 'roster.preview'] }, createdAt: { gte: started } },
      });
      const add = logs.find((l) => l.action === 'roster.add_student');
      expect((add?.payload as { params?: unknown })?.params).toEqual({ student: code('S1'), class: CLASS_A });
      expect(logs.some((l) => l.action === 'roster.import' && JSON.stringify(l.payload).includes(CLASS_A))).toBe(true);
      const text = JSON.stringify(logs.map((l) => l.payload));
      for (const secret of ['Học sinh Một', 'Học sinh Hai', '2010-03-04', mail('s1')]) expect(text).not.toContain(secret);
    });
  });

  describe('Người dùng → Thêm và in phiếu cả lớp', () => {
    let t1: { id: string; slip: AccountSlipDto };

    it('không nhận mật khẩu, vai trò Học sinh; Giáo viên thiếu hồ sơ → 400', async () => {
      await admin.post('/users').send({ email: mail('x'), fullName: 'X', roles: ['EDITOR'], password: PASSWORD }).expect(400);
      const student = await admin.post('/users').send({ email: mail('x'), fullName: 'X', roles: ['STUDENT'] }).expect(400);
      expect(JSON.stringify(student.body)).toContain('Học sinh được thêm ở Học vụ');
      await admin.post('/users').send({ email: mail('x'), fullName: 'X', roles: ['TEACHER'] }).expect(400);
      expect(await prisma.user.count({ where: { emails: hasLogin(mail('x')) } })).toBe(0);
    });

    it('Giáo viên đủ hồ sơ: chủ nhiệm lớp, hiện trong danh sách giáo viên, có phiếu, kích hoạt bằng mã; ghi user.create kèm vai trò', async () => {
      const res = await admin
        .post('/users')
        .send({ email: mail('t1'), fullName: 'Giáo viên Một', roles: ['TEACHER'], teacher: { code: code('T1'), departmentId, homeroomClassId: classBId } })
        .expect(201);
      t1 = { id: res.body.user.id, slip: res.body.slip };
      expect(res.body.user).toMatchObject({ status: 'PENDING', code: code('T1'), className: CLASS_B, missingProfile: null });
      expect(t1.slip.loginId).toBe(code('T1'));
      const teachers = (await admin.get('/academic/teachers').expect(200)).body as { userId: string }[];
      expect(teachers.some((t) => t.userId === t1.id)).toBe(true);
      const audit = await prisma.auditLog.findFirst({ where: { action: 'user.create', targetId: BigInt(t1.id) } });
      expect((audit?.payload as { params?: { roles?: string[] } })?.params?.roles).toEqual(['TEACHER']);
      await activate(code('T1'), t1.slip.activationCode).expect(200);

      // Giáo viên kiêm vai trò khác; trùng mã giáo viên → 409.
      const t2 = await admin
        .post('/users')
        .send({ email: mail('t2'), fullName: 'Giáo viên Hai', roles: ['TEACHER', 'EDITOR'], teacher: { code: code('T2'), departmentId } })
        .expect(201);
      expect([...(t2.body.user.roles as string[])].sort((a, b) => a.localeCompare(b))).toEqual(['EDITOR', 'TEACHER']);
      await activate(code('T2'), t2.body.slip.activationCode).expect(200);
      await admin
        .post('/users')
        .send({ email: mail('t3'), fullName: 'Trùng', roles: ['TEACHER'], teacher: { code: code('T1'), departmentId } })
        .expect(409);
    });

    it('nhân sự không phải giáo viên: chờ kích hoạt, phiếu đăng nhập bằng email; Quản trị cấp lại mã được', async () => {
      const res = await admin.post('/users').send({ email: mail('e1'), fullName: 'Biên tập Một', roles: ['EDITOR'] }).expect(201);
      expect(res.body.slip).toMatchObject({ loginId: mail('e1'), className: null });
      const again = await admin.post(`/roster/users/${res.body.user.id}/activation-code`).expect(200);
      expect(again.body.loginId).toBe(mail('e1'));
      await activate(mail('e1'), res.body.slip.activationCode).expect(400);
      await activate(mail('e1'), again.body.activationCode).expect(200);
    });

    it('chủ nhiệm in phiếu lớp mình (chỉ em chờ kích hoạt), lớp khác 403; giáo viên thường 403; BGH được', async () => {
      await principal.post(`/roster/classes/${classBId}/students`).send({ code: code('S7'), fullName: 'Học sinh Bảy' }).expect(201);
      const homeroom = await loginAs(code('T1'), NEW_PASSWORD);
      const slips = (await homeroom.post(`/roster/classes/${classBId}/activation-codes`).expect(200)).body as AccountSlipDto[];
      expect(slips.map((s) => s.loginId)).toEqual([code('S7')]);
      await homeroom.post(`/roster/classes/${classAId}/activation-codes`).expect(403);
      const plain = await loginAs(code('T2'), NEW_PASSWORD);
      await plain.post(`/roster/classes/${classBId}/activation-codes`).expect(403);
      // Lớp A: S1 đã kích hoạt nên không có phiếu; S2, S3, S4 còn chờ.
      const bgh = (await principal.post(`/roster/classes/${classAId}/activation-codes`).expect(200)).body as AccountSlipDto[];
      expect(bgh.map((s) => s.loginId).sort()).toEqual([code('S2'), code('S3'), code('S4')]);
    });

    it('sửa vai trò: thêm Giáo viên cần hồ sơ; bỏ Giáo viên khi còn chủ nhiệm → 409; tài khoản học sinh không đổi vai trò', async () => {
      const editor = (await admin.post('/users').send({ email: mail('e2'), fullName: 'Biên tập Hai', roles: ['EDITOR'] }).expect(201)).body.user;
      await admin.patch(`/users/${editor.id}`).send({ roles: ['EDITOR', 'TEACHER'] }).expect(400);
      const updated = await admin
        .patch(`/users/${editor.id}`)
        .send({ roles: ['EDITOR', 'TEACHER'], teacher: { code: code('T4'), departmentId } })
        .expect(200);
      expect(updated.body).toMatchObject({ code: code('T4'), missingProfile: null });
      const audit = await prisma.auditLog.findFirst({ where: { action: 'user.update', targetId: BigInt(editor.id) }, orderBy: { id: 'desc' } });
      expect((audit?.payload as { params?: { previousRoles?: string[] } })?.params?.previousRoles).toEqual(['EDITOR']);
      let teachers = (await admin.get('/academic/teachers').expect(200)).body as { userId: string }[];
      expect(teachers.some((t) => t.userId === editor.id)).toBe(true);

      // Bỏ vai trò Giáo viên (không phân công, không chủ nhiệm): hồ sơ giữ lại, nhưng không còn trong danh sách chọn giáo viên.
      await admin.patch(`/users/${editor.id}`).send({ roles: ['EDITOR'] }).expect(200);
      expect(await prisma.teacherProfile.count({ where: { userId: BigInt(editor.id) } })).toBe(1);
      teachers = (await admin.get('/academic/teachers').expect(200)).body as { userId: string }[];
      expect(teachers.some((t) => t.userId === editor.id)).toBe(false);
      await admin.patch(`/users/${editor.id}`).send({ roles: ['EDITOR', 'STUDENT'] }).expect(400);

      const removed = await admin.patch(`/users/${t1.id}`).send({ roles: ['EDITOR'] }).expect(409);
      expect(removed.body.message).toContain(CLASS_B);

      const student = await findUser(code('S1'));
      await admin.patch(`/users/${student!.id}`).send({ roles: ['STUDENT', 'EDITOR'] }).expect(400);
      await admin.patch(`/users/${student!.id}`).send({ fullName: 'Học sinh Một' }).expect(200);
    });
  });

  describe('tài khoản thiếu hồ sơ', () => {
    it('có nhãn, lọc được, bổ sung hồ sơ giáo viên (chờ kích hoạt → có phiếu) và học sinh (đã kích hoạt → không phiếu)', async () => {
      const roles = await prisma.role.findMany({ where: { code: { in: ['TEACHER', 'STUDENT'] } } });
      const roleId = (c: string) => roles.find((r) => r.code === c)!.id;
      const t = await prisma.user.create({
        data: { emails: newLogin(mail('m1')), fullName: 'Thiếu hồ sơ GV', passwordHash: UNUSABLE_PASSWORD_HASH, status: 'PENDING', roles: { create: { roleId: roleId('TEACHER') } } },
      });
      const s = await prisma.user.create({
        data: { emails: newLogin(mail('m2')), fullName: 'Thiếu hồ sơ HS', passwordHash: 'x', status: 'ACTIVE', roles: { create: { roleId: roleId('STUDENT') } } },
      });

      const missing = await admin.get('/users').query({ missingProfile: 'true', q: `c48.m` }).expect(200);
      const byId = new Map((missing.body.items as UserDto[]).map((u) => [u.id, u.missingProfile]));
      expect(byId.get(t.id.toString())).toBe('TEACHER');
      expect(byId.get(s.id.toString())).toBe('STUDENT');

      await admin.post(`/users/${t.id}/profile`).send({ kind: 'STUDENT', code: code('S8'), classId: classAId }).expect(400);
      const teacher = await admin.post(`/users/${t.id}/profile`).send({ kind: 'TEACHER', code: code('T5'), departmentId }).expect(200);
      expect(teacher.body.user.missingProfile).toBeNull();
      expect(teacher.body.slip).toMatchObject({ loginId: code('T5') });
      await admin.post(`/users/${t.id}/profile`).send({ kind: 'TEACHER', code: code('T6'), departmentId }).expect(409);

      await admin.post(`/users/${s.id}/profile`).send({ kind: 'STUDENT', code: code('S1'), classId: classAId }).expect(409);
      const student = await admin
        .post(`/users/${s.id}/profile`)
        .send({ kind: 'STUDENT', code: code('S8'), classId: classAId, birthDate: '2010-01-02', gender: 'MALE' })
        .expect(200);
      expect(student.body.slip).toBeNull();
      expect(student.body.user).toMatchObject({ missingProfile: null, code: code('S8'), className: CLASS_A });
      await admin.post(`/users/${s.id}/profile`).send({ kind: 'STUDENT', code: code('S9'), classId: oldClassId }).expect(409);

      const after = await admin.get('/users').query({ missingProfile: 'true', q: `c48.m` }).expect(200);
      expect(after.body.total).toBe(0);
      const log = await prisma.auditLog.findFirst({ where: { action: 'user.complete_profile', targetId: s.id } });
      expect((log?.payload as { params?: unknown })?.params).toEqual({ kind: 'STUDENT', code: code('S8'), class: CLASS_A });
    });
  });
});
