import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type {
  AccountSlipDto,
  RosterConfirmDto,
  RosterKind,
  RosterPreviewDto,
} from '@pvh/shared';
import { assertPermission, can } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import { isUniqueViolation } from '../../common/utils/prisma-errors.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { RedisService } from '../../infrastructure/queue/redis.service.js';
import { ActivationService, UNUSABLE_PASSWORD_HASH } from '../activation/activation.service.js';
import { isHomeroomOf } from '../academic/homeroom.js';
import { assertClassOpen } from '../academic/school-year-guard.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import type { AddStudentInput, StudentProfileInput, TeacherProfileInput } from './dto/roster.dto.js';
import { normalizeHeader, readRoster, type RawRow } from './excel.js';
import {
  classKey,
  validateRows,
  type RosterClass,
  type RosterContext,
  type RosterData,
  type ValidatedRow,
} from './roster-validate.js';
import { activeEnrollmentWhere } from '../academic/enrollment.js';
import { CLASS_NAME_SELECT, className, classNameOf } from '../academic/class-name.js';
import { USER_EMAILS, loginEmail } from '../users/user-emails.js';

const PREVIEW_TTL_SEC = 30 * 60;

interface StoredPreview {
  kind: RosterKind;
  actorId: string;
  schoolYearId: string;
  raw: RawRow[];
  // Bước 48: bản xem trước theo MỘT lớp (Học vụ → lớp, quyền academic:manage); không có = nhập cả trường (student:import).
  classId?: string;
}

interface ValidateOptions {
  fixedClass?: RosterClass;
  profileOnly?: boolean;
}

// Lớp đang thêm học sinh: thuộc năm học hiện hành và năm còn mở.
type AddingClass = RosterClass & { schoolYearId: bigint };

// Nhập danh sách giáo viên/học sinh từ Excel (xem trước → xác nhận) và phát hành mã kích hoạt (bước 14).
// Bước 48: MỌI đường tạo giáo viên/học sinh (Excel cả trường, Excel theo lớp, thêm một học sinh, Người dùng → Thêm có vai trò
// Giáo viên, bổ sung hồ sơ) kiểm dữ liệu bằng validateRows (`validateInput`/`validateOne`) và ghi bằng `createAccounts`/`createProfiles`.
// Quyền: nhập cả trường và giáo viên `student:import` (ADMIN); thêm học sinh vào một lớp `academic:manage` (ADMIN, BGH);
// cấp lại mã: ADMIN hoặc chủ nhiệm đúng lớp; in phiếu cả lớp: `academic:manage` hoặc chủ nhiệm đúng lớp.
@Injectable()
export class RosterService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly redis: RedisService,
    private readonly activation: ActivationService,
    private readonly audit: AuditLogService,
  ) {}

  // Bước 1 (cả trường): đọc và kiểm tra từng dòng, chưa ghi gì vào CSDL. Dữ liệu thô giữ trong Redis 30 phút (không ghi đĩa).
  async preview(actor: AuthUser, kind: RosterKind, file: Buffer, ip?: string): Promise<RosterPreviewDto> {
    assertPermission(actor, 'student:import');
    const client = this.redisOrThrow();
    const year = await this.currentYear();
    const raw = await readRoster(file, kind);
    return this.storePreview(client, actor, kind, year.id, raw, undefined, ip);
  }

  // Bước 48 – xem trước danh sách học sinh của MỘT lớp: cùng file mẫu, cột Lớp tuỳ chọn. Kiểm quyền và lớp TRƯỚC khi đọc file
  // (`readFile`), như nhập điểm/trắc nghiệm.
  async previewForClass(actor: AuthUser, classId: string, readFile: () => Promise<Buffer>, ip?: string): Promise<RosterPreviewDto> {
    assertPermission(actor, 'academic:manage');
    const client = this.redisOrThrow();
    const cls = await this.classForAdding(classId);
    const file = await readFile();
    if (file.length === 0) throw new BadRequestException('Chưa chọn file Excel');
    const raw = await readRoster(file, 'STUDENT', { classOptional: true });
    return this.storePreview(client, actor, 'STUDENT', cls.schoolYearId, raw, cls, ip);
  }

  // Bước 2: kiểm tra lại với CSDL hiện tại rồi tạo các dòng hợp lệ trong MỘT transaction. Mỗi bản xem trước chỉ dùng được một lần.
  async confirm(actor: AuthUser, previewId: string, ip?: string): Promise<RosterConfirmDto> {
    // Chặn người không có quyền nào trước khi đọc Redis; quyền đúng theo phạm vi kiểm sau khi biết bản xem trước là loại nào.
    if (!can(actor, 'student:import') && !can(actor, 'academic:manage')) assertPermission(actor, 'student:import');
    const client = this.redisOrThrow();
    if (!/^[0-9a-f-]{36}$/.test(previewId)) throw new NotFoundException('Bản xem trước không tồn tại hoặc đã hết hạn');

    const json = await client.getdel(this.redis.key('roster', 'preview', previewId));
    const stored = json ? (JSON.parse(json) as StoredPreview) : null;
    if (!stored || stored.actorId !== actor.id) {
      throw new NotFoundException('Bản xem trước không tồn tại hoặc đã hết hạn, hãy tải file lên lại');
    }
    // Bản xem trước sống 30 phút: lớp có thể đã bị đóng/đổi năm hiện hành trong lúc đó nên kiểm lại.
    let cls: AddingClass | undefined;
    if (stored.classId) {
      assertPermission(actor, 'academic:manage');
      cls = await this.classForAdding(stored.classId);
    } else {
      assertPermission(actor, 'student:import');
    }

    const yearId = cls ? cls.schoolYearId : BigInt(stored.schoolYearId);
    const validated = await this.validateInput(stored.kind, yearId, stored.raw, { fixedClass: cls });
    const okRows = validated.flatMap((v) => (v.data ? [v.data] : []));
    const skipped = validated.length - okRows.length;
    if (okRows.length === 0) return { created: 0, skipped, slips: [] };

    const slips = await this.inTransaction(
      (tx) => this.createAccounts(tx, stored.kind, okRows, yearId, actor.id),
      'Có mã hoặc email vừa được tạo ở nơi khác, hãy tải file lên lại để xem trước',
    );

    // Chỉ ghi số lượng (và tên lớp khi thêm theo lớp), không ghi danh sách học sinh vào nhật ký.
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'roster.import',
      targetType: cls ? 'class' : undefined,
      targetId: cls ? cls.id.toString() : undefined,
      params: { kind: stored.kind, created: slips.length, skipped, class: cls?.name },
      ok: true,
      ip,
    });
    return { created: slips.length, skipped, slips };
  }

  // Bước 48 – thêm MỘT học sinh vào lớp (chuyển trường đến giữa năm…). Mã đã có → 409, không tự chuyển lớp.
  async addStudent(actor: AuthUser, classId: string, input: AddStudentInput, ip?: string): Promise<AccountSlipDto> {
    assertPermission(actor, 'academic:manage');
    const cls = await this.classForAdding(classId);
    const data = await this.validateOne(
      'STUDENT',
      cls.schoolYearId,
      {
        code: input.code,
        fullName: input.fullName,
        birthDate: input.birthDate ?? '',
        gender: input.gender === 'MALE' ? 'Nam' : input.gender === 'FEMALE' ? 'Nữ' : '',
        email: input.email ?? '',
      },
      { fixedClass: cls },
    );
    const [slip] = await this.inTransaction(
      (tx) => this.createAccounts(tx, 'STUDENT', [data], cls.schoolYearId, actor.id),
      'Mã hoặc email vừa được dùng cho tài khoản khác, hãy kiểm tra lại',
    );
    // Như academic.student.leave: chỉ mã học sinh + lớp, không họ tên, ngày sinh, email.
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'roster.add_student',
      targetType: 'user',
      targetId: slip!.userId,
      params: { student: data.code, class: cls.name },
      ok: true,
      ip,
    });
    return slip!;
  }

  // Cấp lại mã kích hoạt cho một tài khoản (quên mật khẩu, mất phiếu). ADMIN (`student:import`): mọi tài khoản chưa khoá,
  // kể cả nhân sự không có hồ sơ (bước 48); giáo viên chủ nhiệm: học sinh thuộc lớp mình chủ nhiệm trong năm học hiện hành.
  // Thu hồi mọi phiên đăng nhập.
  async reissue(actor: AuthUser, userId: string, ip?: string): Promise<AccountSlipDto> {
    const id = parseId(userId);
    const user = await this.prisma.user.findUnique({
      where: { id },
      include: {
        emails: USER_EMAILS,
        studentProfile: true,
        teacherProfile: true,
        enrollments: { where: { class: { schoolYear: { isCurrent: true } } }, include: { class: { include: { grade: true } } } },
      },
    });
    if (!user) {
      // Người không đủ quyền không phân biệt được "không tồn tại" với "không phải học sinh của lớp mình".
      if (!can(actor, 'student:import')) assertPermission(actor, 'student:import');
      throw new NotFoundException('Không tìm thấy tài khoản');
    }
    const enrollment = user.enrollments[0];
    if (!can(actor, 'student:import')) {
      const allowed = !!user.studentProfile && !!enrollment && (await isHomeroomOf(this.prisma, actor, enrollment.classId));
      if (!allowed) assertPermission(actor, 'student:import');
    }
    if (user.status === 'LOCKED') throw new ConflictException('Tài khoản đang bị khóa, hãy mở khóa trước khi cấp lại mã');
    const loginId = user.studentProfile?.studentCode ?? user.teacherProfile?.teacherCode ?? loginEmail(user);
    if (!loginId) throw new ConflictException('Tài khoản không có mã hay email để đăng nhập');

    const issued = await this.prisma.$transaction(async (tx) => {
      const result = await this.activation.issue(tx, id, actor.id);
      await tx.userToken.updateMany({ where: { purpose: 'REFRESH', userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
      return result;
    });
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'roster.reissue_code',
      targetType: 'user',
      targetId: user.id.toString(),
      params: { loginId: user.studentProfile?.studentCode ?? user.teacherProfile?.teacherCode },
      ok: true,
      ip,
    });
    return {
      userId: user.id.toString(),
      loginId,
      fullName: user.fullName,
      className: classNameOf(enrollment?.class) ?? null,
      email: loginEmail(user),
      activationCode: issued.code,
      expiresAt: issued.expiresAt.toISOString(),
    };
  }

  // Phát hành phiếu cho cả lớp: chỉ học sinh đang học và còn CHỜ KÍCH HOẠT (không đụng tài khoản đã dùng); mã cũ chưa dùng bị thay.
  async issueForClass(actor: AuthUser, classId: string, ip?: string): Promise<AccountSlipDto[]> {
    // Kiểm quyền trước khi tìm lớp (như listClassStudents): người không phải chủ nhiệm không dò được lớp nào tồn tại.
    if (!can(actor, 'academic:manage') && !(await isHomeroomOf(this.prisma, actor, parseId(classId)))) {
      assertPermission(actor, 'academic:manage');
    }
    const cls = await this.prisma.schoolClass.findUnique({ where: { id: parseId(classId) }, include: { grade: true, schoolYear: true } });
    if (!cls) throw new NotFoundException('Không tìm thấy lớp');
    if (!cls.schoolYear.isCurrent) throw new ConflictException('Chỉ in phiếu kích hoạt cho lớp của năm học hiện hành');
    const students = await this.prisma.classEnrollment.findMany({
      where: activeEnrollmentWhere({ classId: cls.id, student: { status: 'PENDING' } }),
      include: { student: { include: { emails: USER_EMAILS, studentProfile: true } } },
    });
    const issued = await this.prisma.$transaction((tx) =>
      this.activation.issueMany(tx, students.map((s) => s.studentId), actor.id),
    );
    const codes = new Map(issued.map((i) => [i.userId, i]));
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'roster.issue_class_codes',
      targetType: 'class',
      targetId: cls.id.toString(),
      params: { class: className(cls), count: issued.length },
      ok: true,
      ip,
    });
    return students
      .filter((s) => s.student.studentProfile)
      .map((s): AccountSlipDto => ({
        userId: s.studentId.toString(),
        loginId: s.student.studentProfile!.studentCode,
        fullName: s.student.fullName,
        className: className(cls),
        email: loginEmail(s.student),
        activationCode: codes.get(s.studentId.toString())!.code,
        expiresAt: codes.get(s.studentId.toString())!.expiresAt.toISOString(),
      }))
      .sort((a, b) => a.loginId.localeCompare(b.loginId));
  }

  // ───────────── Đường tạo dùng chung (bước 48) ─────────────

  // Tạo tài khoản CHỜ KÍCH HOẠT + vai trò + hồ sơ (+ xếp lớp / gán chủ nhiệm) + mã kích hoạt, trong transaction của người gọi.
  // `rows` phải đến từ validateRows. `extraRoleIds`: vai trò cộng thêm (vd. Giáo viên kiêm BGH tạo ở trang Người dùng).
  async createAccounts(
    tx: Prisma.TransactionClient,
    kind: RosterKind,
    rows: RosterData[],
    yearId: bigint | null,
    actorId: string,
    extraRoleIds: number[] = [],
  ): Promise<AccountSlipDto[]> {
    if (rows.length === 0) return [];
    const role = await tx.role.findUniqueOrThrow({ where: { code: kind === 'STUDENT' ? 'STUDENT' : 'TEACHER' } });
    const roleIds = [...new Set([role.id, ...extraRoleIds])];
    // Cấp sẵn id để nối các bảng con bằng createMany (nhanh hơn nhiều so với 800+ lần create lồng nhau).
    const ids = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT nextval(pg_get_serial_sequence('users', 'id')) AS id FROM generate_series(1, ${rows.length}::int)`;
    const userIds = ids.map((i) => BigInt(i.id));

    await tx.user.createMany({
      data: rows.map((r, i) => ({
        id: userIds[i]!,
        fullName: r.fullName,
        phone: r.phone,
        passwordHash: UNUSABLE_PASSWORD_HASH,
        status: 'PENDING' as const,
      })),
    });
    await tx.userEmail.createMany({ data: rows.flatMap((r, i) => (r.email ? [{ userId: userIds[i]!, purpose: 'LOGIN' as const, address: r.email }] : [])) });
    await tx.userRole.createMany({ data: userIds.flatMap((userId) => roleIds.map((roleId) => ({ userId, roleId }))) });
    await this.createProfiles(tx, kind, rows, userIds, yearId);

    const issued = await this.activation.issueMany(tx, userIds, actorId);
    return rows
      .map((r, i): AccountSlipDto => ({
        userId: userIds[i]!.toString(),
        loginId: r.code,
        fullName: r.fullName,
        className: r.className,
        email: r.email,
        activationCode: issued[i]!.code,
        expiresAt: issued[i]!.expiresAt.toISOString(),
      }))
      .sort((a, b) => (a.className ?? '').localeCompare(b.className ?? '') || a.loginId.localeCompare(b.loginId));
  }

  // Hồ sơ giáo viên/học sinh cho tài khoản (mới tạo hoặc đã có – bổ sung hồ sơ, thêm vai trò Giáo viên).
  async createProfiles(
    tx: Prisma.TransactionClient,
    kind: RosterKind,
    rows: RosterData[],
    userIds: bigint[],
    yearId: bigint | null,
  ): Promise<void> {
    if (kind === 'STUDENT') {
      if (!yearId) throw new BadRequestException('Chưa có năm học hiện hành');
      await tx.studentProfile.createMany({
        data: rows.map((r, i) => ({ userId: userIds[i]!, studentCode: r.code, birthDate: r.birthDate, gender: r.gender })),
      });
      await tx.classEnrollment.createMany({
        data: rows.map((r, i) => ({ studentId: userIds[i]!, classId: r.classId! })),
      });
      return;
    }
    await tx.teacherProfile.createMany({
      data: rows.map((r, i) => ({ userId: userIds[i]!, teacherCode: r.code, departmentId: r.departmentId })),
    });
    for (const [i, r] of rows.entries()) {
      if (!r.homeroomClassId) continue;
      const { count } = await tx.schoolClass.updateMany({
        where: { id: r.homeroomClassId, homeroomTeacherId: null },
        data: { homeroomTeacherId: userIds[i]! },
      });
      if (count !== 1) throw new ConflictException(`Lớp ${r.className} vừa được gán giáo viên chủ nhiệm khác, hãy thử lại`);
    }
  }

  // Kiểm MỘT người (form thêm/bổ sung hồ sơ) bằng đúng validateRows. Mã đã có → 409, lỗi dữ liệu → 400.
  async validateOne(kind: RosterKind, yearId: bigint | null, cells: Record<string, string>, options: ValidateOptions = {}): Promise<RosterData> {
    const [row] = await this.validateInput(kind, yearId, [{ row: 1, cells, formula: false }], options);
    if (row!.data) return row!.data;
    if (row!.dto.status === 'skip') {
      throw new ConflictException(
        kind === 'STUDENT' && options.fixedClass ? row!.dto.messages[0] : `Mã ${row!.dto.code} đã có trong hệ thống`,
      );
    }
    throw new BadRequestException(row!.dto.messages.join('; '));
  }

  // Ô dữ liệu của một giáo viên từ form (id tổ/lớp → tên như trong file Excel), để kiểm bằng validateRows.
  async teacherCells(input: TeacherProfileInput, account: { email?: string | null; fullName: string; phone?: string | null }) {
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true }, select: { id: true } });
    const [department, homeroom] = await Promise.all([
      this.prisma.department.findUnique({ where: { id: parseId(input.departmentId) }, select: { name: true } }),
      input.homeroomClassId
        ? this.prisma.schoolClass.findUnique({ where: { id: parseId(input.homeroomClassId) }, select: { ...CLASS_NAME_SELECT, schoolYearId: true } })
        : null,
    ]);
    if (!department) throw new BadRequestException('Tổ chuyên môn không tồn tại');
    if (input.homeroomClassId && (!homeroom || homeroom.schoolYearId !== year?.id)) {
      throw new BadRequestException('Lớp chủ nhiệm không thuộc năm học hiện hành');
    }
    return {
      yearId: year?.id ?? null,
      cells: {
        code: input.code,
        fullName: account.fullName,
        email: account.email ?? '',
        department: department.name,
        phone: account.phone ?? '',
        homeroomClass: classNameOf(homeroom) ?? '',
      },
    };
  }

  // Ô dữ liệu của một học sinh từ form bổ sung hồ sơ; lớp phải thuộc năm hiện hành và còn mở.
  async studentCells(input: StudentProfileInput, fullName: string) {
    const cls = await this.classForAdding(input.classId);
    return {
      cls,
      cells: {
        code: input.code,
        fullName,
        birthDate: input.birthDate ?? '',
        gender: input.gender === 'MALE' ? 'Nam' : input.gender === 'FEMALE' ? 'Nữ' : '',
      },
    };
  }

  // Lớp đang thêm học sinh: phải thuộc năm học hiện hành và năm còn mở (409 tiếng Việt).
  async classForAdding(classId: string): Promise<AddingClass> {
    const cls = await this.prisma.schoolClass.findUnique({ where: { id: parseId(classId) }, include: { grade: true, schoolYear: true } });
    if (!cls) throw new NotFoundException('Không tìm thấy lớp');
    if (!cls.schoolYear.isCurrent) {
      throw new ConflictException(`Lớp ${className(cls)} thuộc năm học ${cls.schoolYear.name}, chỉ thêm học sinh vào lớp của năm học hiện hành`);
    }
    await assertClassOpen(this.prisma, cls.id);
    return { id: cls.id, name: className(cls), homeroomTeacherId: cls.homeroomTeacherId, schoolYearId: cls.schoolYearId };
  }

  // Nạp từ CSDL đúng những mã/email/lớp/tổ có trong dữ liệu rồi kiểm tra từng dòng bằng validateRows.
  async validateInput(kind: RosterKind, yearId: bigint | null, raw: RawRow[], options: ValidateOptions = {}): Promise<ValidatedRow[]> {
    const codes = [...new Set(raw.map((r) => (r.cells.code ?? '').trim().toUpperCase()).filter(Boolean))];
    const emails = options.profileOnly ? [] : [...new Set(raw.map((r) => (r.cells.email ?? '').trim().toLowerCase()).filter(Boolean))];
    const [classes, departments, students, teachers, users] = await Promise.all([
      yearId ? this.prisma.schoolClass.findMany({ where: { schoolYearId: yearId }, include: { grade: true } }) : [],
      this.prisma.department.findMany(),
      this.prisma.studentProfile.findMany({
        where: { studentCode: { in: codes } },
        select: {
          studentCode: true,
          user: {
            select: {
              fullName: true,
              enrollments: {
                where: { OR: [{ status: 'GRADUATED' }, { class: { schoolYear: { isCurrent: true } } }] },
                select: { status: true, class: { select: { ...CLASS_NAME_SELECT, schoolYear: { select: { name: true, isCurrent: true } } } } },
              },
            },
          },
        },
      }),
      this.prisma.teacherProfile.findMany({ where: { teacherCode: { in: codes } }, select: { teacherCode: true } }),
      // Bổ sung bước 43: email cá nhân đang dùng để đăng nhập cũng coi như đã có (không cấp làm email đăng nhập mới).
      emails.length
        ? this.prisma.userEmail.findMany({ where: { address: { in: emails }, OR: [{ purpose: 'LOGIN' }, { loginEnabled: true }] }, select: { address: true } })
        : [],
    ]);
    const graduated = (s: (typeof students)[number]) => s.user.enrollments.find((e) => e.status === 'GRADUATED');
    const ctx: RosterContext = {
      classes: new Map(
        classes.map((c) => [classKey(className(c)), { id: c.id, name: className(c), homeroomTeacherId: c.homeroomTeacherId }]),
      ),
      departments: new Map(departments.map((d) => [normalizeHeader(d.name), { id: d.id, name: d.name }])),
      existingStudentCodes: new Set(students.map((s) => s.studentCode)),
      graduatedStudentCodes: new Map(students.flatMap((s) => { const g = graduated(s); return g ? [[s.studentCode, g.class.schoolYear.name] as const] : []; })),
      existingTeacherCodes: new Set(teachers.map((t) => t.teacherCode)),
      existingEmails: new Set(users.map((u) => u.address)),
      existingStudents: new Map(
        students.map((s) => [
          s.studentCode,
          { fullName: s.user.fullName, className: classNameOf(s.user.enrollments.find((e) => e.class.schoolYear.isCurrent)?.class) ?? null },
        ]),
      ),
      fixedClass: options.fixedClass,
      profileOnly: options.profileOnly,
    };
    return validateRows(kind, raw, ctx);
  }

  // Chạy transaction ghi tài khoản; trùng khoá duy nhất (mã/email vừa được tạo nơi khác) → 409 tiếng Việt.
  async inTransaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>, conflictMessage: string): Promise<T> {
    try {
      return await this.prisma.$transaction(fn, { timeout: 120_000, maxWait: 10_000 });
    } catch (err) {
      if (isUniqueViolation(err)) throw new ConflictException(conflictMessage);
      throw err;
    }
  }

  // ───────────── Hỗ trợ ─────────────

  private redisOrThrow() {
    const client = this.redis.client;
    if (!client) throw new ServiceUnavailableException('Nhập danh sách cần Redis (REDIS_URL) để lưu bản xem trước');
    return client;
  }

  private async storePreview(
    client: NonNullable<RedisService['client']>,
    actor: AuthUser,
    kind: RosterKind,
    yearId: bigint,
    raw: RawRow[],
    cls: AddingClass | undefined,
    ip?: string,
  ): Promise<RosterPreviewDto> {
    if (raw.length === 0) throw new BadRequestException('File không có dòng dữ liệu nào');
    const previewId = randomUUID();
    const stored: StoredPreview = { kind, actorId: actor.id, schoolYearId: yearId.toString(), raw, classId: cls?.id.toString() };
    await client.set(this.redis.key('roster', 'preview', previewId), JSON.stringify(stored), 'EX', PREVIEW_TTL_SEC);

    const rows = (await this.validateInput(kind, yearId, raw, { fixedClass: cls })).map((v) => v.dto);
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    await this.audit.record({
      userId: actor.id,
      channel: 'web',
      action: 'roster.preview',
      params: { kind, rows: rows.length, ok: count('ok'), skipped: count('skip'), errors: count('error'), class: cls?.name },
      ok: true,
      ip,
    });
    return {
      previewId,
      kind,
      total: rows.length,
      ok: count('ok'),
      skipped: count('skip'),
      errors: count('error'),
      rows,
      expiresAt: new Date(Date.now() + PREVIEW_TTL_SEC * 1000).toISOString(),
    };
  }

  private async currentYear() {
    const year = await this.prisma.schoolYear.findFirst({ where: { isCurrent: true } });
    if (!year) throw new BadRequestException('Chưa có năm học hiện hành, hãy tạo năm học trước khi nhập danh sách');
    return year;
  }
}
