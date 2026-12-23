// Bước 57 – GET /public/grades (mục "Khối lớp" của website công khai): không cần đăng nhập, luôn 3 khối, chỉ năm hiện hành,
// đếm đúng học sinh đang học, số tài liệu khớp /public/library/items?gradeLevel=N, không lộ dữ liệu cá nhân/chủ nhiệm/sĩ số lớp.
// Test tạo dữ liệu riêng (hậu tố RUN) ở khối 12 rồi so chênh lệch với lúc đầu, xong thì dọn.
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { LibraryListDto, PublicGradeDto, PublicGradesDto } from '@pvh/shared';
import request from 'supertest';
import { App } from 'supertest/types.js';
import { AppModule } from './../src/app.module.js';
import { PrismaService } from './../src/infrastructure/database/prisma.service.js';
import { ensureCombination } from '../src/features/academic/catalog.js';
import { hasLogin } from '../src/features/users/user-emails.js';

const RUN = String(Date.now()).slice(-7);
const LEVEL = 12;
// Khoá không bao giờ được có trong phản hồi (định danh nội bộ, chủ nhiệm, dữ liệu cá nhân).
const FORBIDDEN_KEY = /^(id|email|code|phone|homeroom.*|.*Id|teacher.*|students?|fullName|scores?)$/i;

function keysOf(value: unknown, out = new Set<string>()): Set<string> {
  if (Array.isArray(value)) for (const v of value) keysOf(v, out);
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      out.add(k);
      keysOf(v, out);
    }
  }
  return out;
}

describe('Khối lớp công khai (bước 57, e2e)', () => {
  let app: INestApplication<App>;
  let prisma: PrismaService;
  const http = () => request(app.getHttpServer());
  const classIds: bigint[] = [];
  const userIds: bigint[] = [];
  const itemIds: bigint[] = [];
  let oldYearId: bigint | null = null;
  let quota: { schoolYearId: bigint; gradeId: bigint; subjectId: bigint } | undefined;

  const grades = async () => (await http().get('/public/grades').expect(200)).body as PublicGradesDto;
  const level = (dto: PublicGradesDto): PublicGradeDto => dto.grades.find((g) => g.level === LEVEL)!;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = moduleFixture.createNestApplication();
    await app.init();
    prisma = app.get(PrismaService);
  });

  afterAll(async () => {
    await prisma.libraryItem.deleteMany({ where: { id: { in: itemIds } } });
    await prisma.classEnrollment.deleteMany({ where: { studentId: { in: userIds } } });
    await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    await prisma.schoolClass.deleteMany({ where: { id: { in: classIds } } });
    if (quota) await prisma.subjectPeriodQuota.deleteMany({ where: quota });
    if (oldYearId) await prisma.schoolYear.delete({ where: { id: oldYearId } });
    await app.close();
  });

  it('không cần đăng nhập, luôn đủ 3 khối của năm hiện hành, chỉ tổng số và thông tin chung', async () => {
    const before = await grades();
    const year = await prisma.schoolYear.findFirstOrThrow({ where: { isCurrent: true } });
    expect(before.schoolYear).toBe(year.name);
    expect(before.grades.map((g) => g.level)).toEqual([10, 11, 12]);

    const grade = await prisma.grade.findUniqueOrThrow({ where: { level: LEVEL } });
    const homeroom = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin('gv.toan@pvh.edu.vn') } });
    // Hai lớp khối 12 năm hiện hành (tên để kiểm sắp tự nhiên), có chủ nhiệm – tên chủ nhiệm không được lọt ra.
    for (const [suffix, combo] of [['A10', null], ['A2', '  ']] as const) {
      const cls = await prisma.schoolClass.create({
        data: { section: `T${RUN}${suffix}`, gradeId: grade.id, schoolYearId: year.id, sessions: 'MORNING', combinationId: await ensureCombination(prisma, combo), homeroomTeacherId: homeroom.id },
      });
      classIds.push(cls.id);
    }
    // Lớp khối 12 của một năm KHÔNG hiện hành.
    oldYearId = (
      await prisma.schoolYear.create({ data: { name: `Y${RUN}`, startDate: new Date('2090-09-01'), endDate: new Date('2091-05-31'), isCurrent: false } })
    ).id;
    const oldClass = await prisma.schoolClass.create({ data: { section: `OLD${RUN}`, gradeId: grade.id, schoolYearId: oldYearId } });
    classIds.push(oldClass.id);

    // Học sinh: 1 đang học (được đếm); 1 đang học nhưng tài khoản khoá; 1 đã chuyển đi; 1 đã nghỉ; 1 ở lớp năm cũ.
    const studentRole = await prisma.role.findUniqueOrThrow({ where: { code: 'STUDENT' } });
    const student = async (key: string, classId: bigint, schoolYearId: bigint, opts: { locked?: boolean; status?: 'STUDYING' | 'TRANSFERRED_OUT' | 'DROPPED' } = {}) => {
      const user = await prisma.user.create({
        data: {
          fullName: `Học sinh ${key} ${RUN}`,
          passwordHash: 'x',
          status: opts.locked ? 'LOCKED' : 'ACTIVE',
          roles: { create: { roleId: studentRole.id } },
          studentProfile: { create: { studentCode: `${key}-${RUN}`.slice(-20), enrollments: { create: { classId, status: opts.status ?? 'STUDYING', leftAt: opts.status && opts.status !== 'STUDYING' ? new Date() : null } } } },
        },
      });
      userIds.push(user.id);
    };
    await student('dang-hoc', classIds[0], year.id);
    await student('khoa', classIds[0], year.id, { locked: true });
    await student('chuyen', classIds[1], year.id, { status: 'TRANSFERRED_OUT' });
    await student('nghi', classIds[1], year.id, { status: 'DROPPED' });
    await student('nam-cu', oldClass.id, oldYearId);

    // Định mức một môn khối 12 (môn chưa có định mức của khối này trong năm hiện hành).
    const used = await prisma.subjectPeriodQuota.findMany({ where: { schoolYearId: year.id, gradeId: grade.id }, select: { subjectId: true } });
    const subject = await prisma.subject.findFirstOrThrow({ where: { id: { notIn: used.map((u) => u.subjectId) } } });
    quota = { schoolYearId: year.id, gradeId: grade.id, subjectId: subject.id };
    await prisma.subjectPeriodQuota.create({ data: { schoolYearId: year.id, gradeId: grade.id, subjectId: subject.id, periodsPerWeek: 3 } });

    // Tài liệu khối 12: chỉ loại khách xem được (ALL, đã đăng) được đếm.
    const category = await prisma.libraryCategory.findFirstOrThrow({ where: { parentId: null } });
    const admin = await prisma.user.findFirstOrThrow({ where: { emails: hasLogin('admin@pvh.edu.vn') } });
    const item = async (key: string, data: { audience?: 'ALL' | 'GRADE' | 'CLASS' | 'TEACHERS_ONLY'; status?: 'PUBLISHED' | 'DRAFT'; gradeLevels?: number[] }) => {
      const row = await prisma.libraryItem.create({
        data: {
          title: `Khối ${key} ${RUN}`,
          slug: `k57-${key}-${RUN}`,
          kind: 'LINK',
          externalUrl: 'https://example.edu.vn/tai-lieu',
          categoryId: category.id,
          gradeId: grade.id,
          source: 'PUBLIC_RELEASE',
          license: 'Tài liệu công khai của Bộ GD&ĐT',
          audience: data.audience ?? 'ALL',
          grades: { create: (data.gradeLevels ?? []).length ? [{ gradeId: grade.id }] : [] },
          status: data.status ?? 'PUBLISHED',
          publishedAt: data.status === 'DRAFT' ? null : new Date(),
          submittedBy: admin.id,
        },
      });
      itemIds.push(row.id);
      return row;
    };
    await item('all', {});
    await item('gv', { audience: 'TEACHERS_ONLY' });
    await item('khoi', { audience: 'GRADE', gradeLevels: [LEVEL] });
    const forClass = await item('lop', { audience: 'CLASS' });
    await prisma.libraryItemClass.create({ data: { itemId: forClass.id, classId: classIds[0] } });
    await item('nhap', { status: 'DRAFT' });

    const after = await grades();
    const b = level(before);
    const a = level(after);
    expect(a.classCount - b.classCount).toBe(2);
    expect(a.studentCount - b.studentCount).toBe(1);
    expect(a.libraryCount - b.libraryCount).toBe(1);
    // Khối khác không đổi.
    for (const l of [10, 11]) expect(after.grades.find((g) => g.level === l)).toEqual(before.grades.find((g) => g.level === l));

    // Lớp: chỉ tên, buổi, tổ hợp (trống → null); sắp tự nhiên; lớp năm cũ không lọt vào.
    const mine = a.classes.filter((c) => c.name.startsWith(`${LEVEL}T${RUN}`));
    expect(mine).toEqual([
      { name: `${LEVEL}T${RUN}A2`, sessions: 'MORNING', subjectCombo: null },
      { name: `${LEVEL}T${RUN}A10`, sessions: 'MORNING', subjectCombo: null },
    ]);
    expect(after.grades.flatMap((g) => g.classes).some((c) => c.name.endsWith(`OLD${RUN}`))).toBe(false);
    for (const c of after.grades.flatMap((g) => g.classes)) expect(Object.keys(c).sort()).toEqual(['name', 'sessions', 'subjectCombo']);

    // Môn: định mức vừa thêm; môn bắt buộc đứng trước môn lựa chọn.
    expect(a.subjects).toContainEqual({ name: subject.name, periodsPerWeek: 3, elective: subject.isElective });
    const electiveFlags = a.subjects.map((s) => s.elective);
    expect(electiveFlags).toEqual([...electiveFlags].sort((x, y) => Number(x) - Number(y)));

    // Số tài liệu trong menu khớp số kết quả của Thư viện số lọc theo khối (/thu-vien?khoi=N).
    for (const g of after.grades) {
      const list = (await http().get(`/public/library/items?gradeLevel=${g.level}&pageSize=1`).expect(200)).body as LibraryListDto;
      expect(list.total).toBe(g.libraryCount);
    }

    // Không lộ dữ liệu cá nhân, chủ nhiệm, định danh nội bộ.
    const keys = [...keysOf(after)];
    expect(keys.filter((k) => FORBIDDEN_KEY.test(k))).toEqual([]);
    const text = JSON.stringify(after);
    const seedStudents = await prisma.user.findMany({ where: { studentProfile: { isNot: null } }, select: { fullName: true }, take: 50 });
    for (const name of [homeroom.fullName, ...seedStudents.map((s) => s.fullName), `Học sinh dang-hoc ${RUN}`, 'HSMAU', 'GVMAU']) {
      expect(text).not.toContain(name);
    }
    for (const id of [...classIds, homeroom.id, ...userIds]) expect(text).not.toMatch(new RegExp(`"${id}"`));
  });
});
