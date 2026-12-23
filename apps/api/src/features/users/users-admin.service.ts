import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  HOMEROOM_PROBLEM_CONSEQUENCE,
  missingProfileOf,
  TEACHING_CONFIRM_REQUIRED,
  type AccountSlipDto,
  type CompleteProfileResultDto,
  type CreateUserResultDto,
  type Role,
  type UserDto,
  type UserListDto,
  type UserStatus,
} from '@pvh/shared';
import { assertPermission } from '../../common/guards/permission.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { parseId } from '../../common/utils/parse-id.js';
import type { Prisma } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { ActivationService, UNUSABLE_PASSWORD_HASH } from '../activation/activation.service.js';
import { hashPassword } from '../auth/password.js';
import { AuditLogService } from '../audit-log/audit-log.service.js';
import { maskEmail } from '../email-notify/email-crypto.js';
import type { TeacherProfileInput } from '../roster/dto/roster.dto.js';
import type { RosterData } from '../roster/roster-validate.js';
import { RosterService } from '../roster/roster.service.js';
import { teachingLeft } from '../teaching/assignment-scope.js';
import {
  STUDENT_ROLE_MESSAGE,
  type CompleteProfileInput,
  type CreateUserInput,
  type ListUsersQuery,
  type UpdateUserInput,
} from './dto/users.dto.js';
import { CLASS_NAME_SELECT, classNameOf } from '../academic/class-name.js';
import { USER_EMAILS, emailFields, loginEmail, hasLogin, usedToLogin, newLogin } from './user-emails.js';

// Có vai trò Giáo viên mà không có hồ sơ giáo viên, hoặc vai trò Học sinh mà không có hồ sơ học sinh (bước 48).
const MISSING_PROFILE_WHERE: Prisma.UserWhereInput = {
  OR: [
    { roles: { some: { role: { code: 'TEACHER' } } }, teacherProfile: { is: null } },
    { roles: { some: { role: { code: 'STUDENT' } } }, studentProfile: { is: null } },
  ],
};

const WITH_ROLES = {
  emails: USER_EMAILS,
  roles: { include: { role: { select: { code: true } } } },
  // Lớp của năm học hiện hành: học sinh đang học lớp nào, giáo viên đang chủ nhiệm lớp nào.
  studentProfile: { select: { studentCode: true, enrollments: { where: { class: { schoolYear: { isCurrent: true } } }, include: { class: { select: { ...CLASS_NAME_SELECT } } } } } },
  teacherProfile: { select: { teacherCode: true, homeroomClasses: { where: { schoolYear: { isCurrent: true } }, select: { ...CLASS_NAME_SELECT } } } },
} satisfies Prisma.UserInclude;

type UserWithRoles = Prisma.UserGetPayload<{ include: typeof WITH_ROLES }>;

// F11 – quản lý người dùng. Chỉ ADMIN (quyền user:manage); AI Agent không có tool cho phần này.
// Bước 48: trang Người dùng quản lý TÀI KHOẢN (khoá, vai trò phụ, phiên) và tạo nhân sự. Giáo viên/học sinh = hồ sơ + tài khoản:
// tạo hay thêm hồ sơ đều đi qua đường dùng chung của RosterService (validateRows + createAccounts/createProfiles).
@Injectable()
export class UsersAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditLogService,
    private readonly roster: RosterService,
    private readonly activation: ActivationService,
  ) {}

  async list(actor: AuthUser, query: ListUsersQuery): Promise<UserListDto> {
    assertPermission(actor, 'user:manage');
    const where: Prisma.UserWhereInput = {
      AND: query.missingProfile ? [MISSING_PROFILE_WHERE] : undefined,
      status: query.status,
      roles: query.role ? { some: { role: { code: query.role } } } : undefined,
      studentProfile: query.classId ? { enrollments: { some: { classId: BigInt(query.classId) } } } : undefined,
      OR: query.q
        ? [
            { fullName: { contains: query.q, mode: 'insensitive' } },
            { emails: hasLogin({ contains: query.q, mode: 'insensitive' }) },
            { studentProfile: { studentCode: { contains: query.q, mode: 'insensitive' } } },
            { teacherProfile: { teacherCode: { contains: query.q, mode: 'insensitive' } } },
          ]
        : undefined,
    };
    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({
        where,
        include: WITH_ROLES,
        orderBy: { id: 'asc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      items: users.map(toUserDto),
      total,
      page: query.page,
      pageSize: query.pageSize,
    };
  }

  // Bước 48: tài khoản mới luôn CHỜ KÍCH HOẠT kèm phiếu mã (không còn mật khẩu ban đầu). Có vai trò Giáo viên thì tạo qua
  // đường hồ sơ dùng chung của nhập danh sách (validateRows + createAccounts); nhân sự khác đăng nhập bằng email.
  // Vẫn ghi `user.create` kèm vai trò để cảnh báo "tài khoản quản trị mới" chạy như cũ.
  async create(
    actor: AuthUser,
    input: CreateUserInput,
    ip?: string,
  ): Promise<CreateUserResultDto> {
    assertPermission(actor, 'user:manage');
    if (input.roles.includes('STUDENT')) throw new BadRequestException(STUDENT_ROLE_MESSAGE);
    if (await this.prisma.user.findFirst({ where: { emails: usedToLogin(input.email) }, select: { id: true } })) {
      throw new ConflictException('Email đã được sử dụng');
    }
    const roleIds = await this.roleIds(input.roles);
    let slip: AccountSlipDto;
    if (input.roles.includes('TEACHER')) {
      if (!input.teacher) throw new BadRequestException('Thêm vai trò Giáo viên cần nhập mã giáo viên và tổ chuyên môn');
      const { yearId, cells } = await this.roster.teacherCells(input.teacher, input);
      const data = await this.roster.validateOne('TEACHER', yearId, cells);
      const slips = await this.roster.inTransaction(
        (tx) => this.roster.createAccounts(tx, 'TEACHER', [data], yearId, actor.id, roleIds),
        'Mã giáo viên hoặc email vừa được dùng cho tài khoản khác, hãy kiểm tra lại',
      );
      slip = slips[0]!;
    } else {
      slip = await this.roster.inTransaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            emails: newLogin(input.email),
            fullName: input.fullName,
            phone: input.phone ?? null,
            passwordHash: UNUSABLE_PASSWORD_HASH,
            status: 'PENDING',
            roles: { create: roleIds.map((roleId) => ({ roleId })) },
          },
        });
        const issued = await this.activation.issue(tx, created.id, actor.id);
        return {
          userId: created.id.toString(),
          loginId: input.email,
          fullName: created.fullName,
          className: null,
          email: input.email,
          activationCode: issued.code,
          expiresAt: issued.expiresAt.toISOString(),
        };
      }, 'Email đã được sử dụng');
    }
    const user = await this.findOrThrow(slip.userId);
    await this.record(actor, 'user.create', user.id, ip, {
      email: loginEmail(user),
      roles: input.roles,
      teacher: input.teacher ? slip.loginId : undefined,
    });
    return { user: toUserDto(user), slip };
  }

  async update(
    actor: AuthUser,
    id: string,
    input: UpdateUserInput,
    ip?: string,
  ): Promise<UserDto> {
    assertPermission(actor, 'user:manage');
    const target = await this.findOrThrow(id);
    const before = target.roles.map((ur) => ur.role.code as Role).sort();
    const rolesChanged =
      !!input.roles && JSON.stringify([...input.roles].sort()) !== JSON.stringify(before);
    let newTeacher: RosterData | null = null;
    if (input.roles && rolesChanged) {
      // Bước 48: học sinh = hồ sơ + tài khoản, vai trò không đổi ở đây; không ai thêm Học sinh bằng tay.
      if (target.studentProfile) throw new BadRequestException('Tài khoản học sinh không đổi được vai trò');
      if (input.roles.includes('STUDENT') && !before.includes('STUDENT')) throw new BadRequestException(STUDENT_ROLE_MESSAGE);
      if (!input.roles.includes('ADMIN')) {
        await this.assertNotLastAdmin(target, 'Không thể gỡ vai trò của quản trị viên cuối cùng');
      }
      if (input.roles.includes('TEACHER') && !before.includes('TEACHER') && !target.teacherProfile) {
        newTeacher = await this.teacherData(target, input.teacher, input.fullName);
      }
      if (before.includes('TEACHER') && !input.roles.includes('TEACHER')) await this.assertNoTeachingLeft(target.id);
    }
    const roleIds = input.roles && rolesChanged ? await this.roleIds(input.roles) : null;
    const user = await this.roster.inTransaction(async (tx) => {
      if (newTeacher) await this.roster.createProfiles(tx, 'TEACHER', [newTeacher], [target.id], null);
      return tx.user.update({
        where: { id: target.id },
        data: {
          fullName: input.fullName,
          phone: input.phone,
          roles: roleIds
            ? {
                deleteMany: {},
                create: roleIds.map((roleId) => ({ roleId })),
              }
            : undefined,
        },
        include: WITH_ROLES,
      });
    }, 'Mã giáo viên vừa được dùng cho tài khoản khác, hãy kiểm tra lại');
    // Đổi vai trò thì đăng xuất mọi phiên như khi khóa (claim `roles` trong access token cũ chỉ còn tối đa 15 phút,
    // và chỉ dùng để chọn cổng giao diện).
    if (rolesChanged) await this.revokeSessions(target.id);
    await this.record(actor, 'user.update', user.id, ip, {
      fullName: input.fullName,
      phone: input.phone,
      roles: input.roles,
      // Bước 26: vai trò cũ khi có đổi, để cảnh báo cho ADMIN nói rõ đổi từ gì sang gì.
      previousRoles: rolesChanged ? before : undefined,
      teacher: newTeacher?.code,
    });
    return toUserDto(user);
  }

  // Bước 48: bổ sung hồ sơ cho tài khoản có vai trò Giáo viên/Học sinh mà thiếu hồ sơ. Kiểm bằng luật của validateRows
  // (bỏ kiểm email vì tài khoản đã có); chỉ cấp mã mới khi tài khoản còn chờ kích hoạt.
  async completeProfile(
    actor: AuthUser,
    id: string,
    input: CompleteProfileInput,
    ip?: string,
  ): Promise<CompleteProfileResultDto> {
    assertPermission(actor, 'user:manage');
    const target = await this.findOrThrow(id);
    const missing = missingOf(target);
    if (!missing) throw new ConflictException('Tài khoản này không thiếu hồ sơ');
    if (missing !== input.kind) {
      throw new BadRequestException(missing === 'TEACHER' ? 'Tài khoản này thiếu hồ sơ giáo viên' : 'Tài khoản này thiếu hồ sơ học sinh');
    }
    let data: RosterData;
    let yearId: bigint | null = null;
    if (input.kind === 'TEACHER') {
      data = await this.teacherData(target, input);
    } else {
      const { cls, cells } = await this.roster.studentCells(input, target.fullName);
      data = await this.roster.validateOne('STUDENT', cls.schoolYearId, cells, { fixedClass: cls, profileOnly: true });
      yearId = cls.schoolYearId;
    }
    const issued = await this.roster.inTransaction(async (tx) => {
      await this.roster.createProfiles(tx, input.kind, [data], [target.id], yearId);
      return target.status === 'PENDING' ? this.activation.issue(tx, target.id, actor.id) : null;
    }, 'Mã vừa được dùng cho tài khoản khác hoặc học sinh đã có lớp ở năm học này, hãy kiểm tra lại');
    const user = await this.findOrThrow(id);
    await this.record(actor, 'user.complete_profile', target.id, ip, {
      kind: input.kind,
      code: data.code,
      class: input.kind === 'STUDENT' ? data.className : undefined,
    });
    return {
      user: toUserDto(user),
      slip: issued
        ? {
            userId: target.id.toString(),
            loginId: data.code,
            fullName: target.fullName,
            className: data.className,
            email: loginEmail(target),
            activationCode: issued.code,
            expiresAt: issued.expiresAt.toISOString(),
          }
        : null,
    };
  }

  // Bước 52: khoá người đang chủ nhiệm/còn phân công còn hiệu lực phải `confirmTeaching` (409 TEACHING_CONFIRM_REQUIRED).
  // Khoá hàng loạt (sự cố, `bulk`) không hỏi: khoá ngay, trả các lớp vừa mất chủ nhiệm hoạt động trong `affectedClasses`.
  async setStatus(actor: AuthUser, id: string, status: UserStatus, ip?: string, options: { confirmTeaching?: boolean } = {}): Promise<UserDto> {
    return (await this.changeStatus(actor, id, status, ip, options)).user;
  }

  async changeStatus(
    actor: AuthUser,
    id: string,
    status: UserStatus,
    ip?: string,
    options: { confirmTeaching?: boolean; bulk?: boolean } = {},
  ): Promise<{ user: UserDto; affectedClasses: { id: bigint; name: string }[] }> {
    assertPermission(actor, 'user:manage');
    const target = await this.findOrThrow(id);
    let affectedClasses: { id: bigint; name: string }[] = [];
    if (status === 'LOCKED') {
      if (target.id.toString() === actor.id) {
        throw new BadRequestException('Không thể tự khóa tài khoản của chính mình');
      }
      await this.assertNotLastAdmin(target, 'Không thể khóa quản trị viên cuối cùng');
      if (target.status !== 'LOCKED') {
        const left = await teachingLeft(this.prisma, target.id);
        affectedClasses = left.homerooms;
        if (!options.bulk && !options.confirmTeaching && (left.homerooms.length > 0 || left.assignments > 0)) {
          throw new ConflictException({ message: lockTeachingMessage(target.fullName, left), code: TEACHING_CONFIRM_REQUIRED });
        }
      }
    }
    // Mở khóa tài khoản chưa từng kích hoạt thì quay về "chờ kích hoạt", không thành ACTIVE với mật khẩu không dùng được.
    const hash = await this.prisma.user.findUniqueOrThrow({ where: { id: target.id }, select: { passwordHash: true } });
    const next = status === 'ACTIVE' && hash.passwordHash === UNUSABLE_PASSWORD_HASH ? 'PENDING' : status;
    const user = await this.prisma.user.update({
      where: { id: target.id },
      data: { status: next },
      include: WITH_ROLES,
    });
    // Khóa xong thì đăng xuất mọi phiên (access token tự vô hiệu vì guard đọc lại CSDL).
    if (status === 'LOCKED') await this.revokeSessions(target.id);
    await this.record(
      actor,
      status === 'LOCKED' ? 'user.lock' : 'user.unlock',
      user.id,
      ip,
      { email: loginEmail(user), ...(affectedClasses.length ? { homeroomClasses: affectedClasses.map((c) => c.name) } : {}) },
    );
    return { user: toUserDto(user), affectedClasses };
  }

  async resetPassword(
    actor: AuthUser,
    id: string,
    newPassword: string,
    ip?: string,
  ): Promise<void> {
    assertPermission(actor, 'user:manage');
    const target = await this.findOrThrow(id);
    const passwordHash = await hashPassword(newPassword);
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: target.id },
        data: {
          passwordHash,
          // Quản trị đặt mật khẩu cho tài khoản chờ kích hoạt thì tài khoản dùng được ngay.
          status: target.status === 'PENDING' ? 'ACTIVE' : undefined,
          // Bước 36: quản trị biết mật khẩu này, nên người dùng phải đổi trước khi dùng tiếp.
          mustChangePassword: true,
        },
      });
      // Bước 48: phiếu cũ còn hạn không được dùng để đặt một mật khẩu khác sau lần đặt lại này.
      await this.activation.revokeUnused(tx, target.id);
    });
    await this.revokeSessions(target.id);
    await this.record(actor, 'user.reset_password', target.id, ip, {
      email: loginEmail(target),
    });
  }

  // Hồ sơ giáo viên mới cho tài khoản đã có (thêm vai trò Giáo viên, bổ sung hồ sơ): cùng luật validateRows, bỏ kiểm email.
  private async teacherData(target: UserWithRoles, teacher: TeacherProfileInput | undefined, fullName?: string): Promise<RosterData> {
    if (!teacher) throw new BadRequestException('Thêm vai trò Giáo viên cho người chưa có hồ sơ cần nhập mã giáo viên và tổ chuyên môn');
    const { yearId, cells } = await this.roster.teacherCells(teacher, {
      fullName: fullName ?? target.fullName,
      email: loginEmail(target),
      phone: target.phone,
    });
    return this.roster.validateOne('TEACHER', yearId, cells, { profileOnly: true });
  }

  // Bỏ vai trò Giáo viên khi còn phân công CÒN HIỆU LỰC (bước 52: phân công học kỳ đã qua chỉ là lịch sử, không chặn) hoặc đang
  // chủ nhiệm năm hiện hành → 409 (chuyển phân công/đổi chủ nhiệm trước). Cùng cách đếm với khoá tài khoản (`teachingLeft`).
  // Hồ sơ giáo viên giữ lại vì là lịch sử (điểm, thời khoá biểu năm cũ).
  private async assertNoTeachingLeft(userId: bigint): Promise<void> {
    const { assignments, homerooms } = await teachingLeft(this.prisma, userId);
    if (assignments === 0 && homerooms.length === 0) return;
    const parts = [
      assignments > 0 ? `còn ${assignments} phân công giảng dạy đang hiệu lực (dùng Chuyển phân công ở trang Phân công)` : null,
      homerooms.length > 0 ? `đang chủ nhiệm lớp ${homerooms.map((c) => c.name).join(', ')} (đổi chủ nhiệm ở Học vụ → lớp)` : null,
    ].filter(Boolean);
    throw new ConflictException(`Chưa bỏ được vai trò Giáo viên: ${parts.join('; ')}`);
  }

  private async findOrThrow(id: string): Promise<UserWithRoles> {
    const user = await this.prisma.user.findUnique({
      where: { id: parseId(id) },
      include: WITH_ROLES,
    });
    if (!user) throw new NotFoundException('Không tìm thấy người dùng');
    return user;
  }

  private async roleIds(codes: Role[]): Promise<number[]> {
    const roles = await this.prisma.role.findMany({
      where: { code: { in: codes } },
    });
    if (roles.length !== codes.length) {
      throw new BadRequestException('Có vai trò không tồn tại');
    }
    return roles.map((r) => r.id);
  }

  // Luôn phải còn ít nhất một ADMIN đang hoạt động ngoài người bị tác động.
  private async assertNotLastAdmin(
    target: UserWithRoles,
    message: string,
  ): Promise<void> {
    const isActiveAdmin =
      target.status === 'ACTIVE' &&
      target.roles.some((ur) => ur.role.code === 'ADMIN');
    if (!isActiveAdmin) return;
    const others = await this.prisma.user.count({
      where: {
        id: { not: target.id },
        status: 'ACTIVE',
        roles: { some: { role: { code: 'ADMIN' } } },
      },
    });
    if (others === 0) throw new BadRequestException(message);
  }

  private async revokeSessions(userId: bigint): Promise<void> {
    await this.prisma.userToken.updateMany({
      where: { purpose: 'REFRESH', userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  }

  private record(
    actor: AuthUser,
    action: string,
    targetId: bigint,
    ip: string | undefined,
    params: Record<string, unknown>,
  ): Promise<void> {
    return this.audit.record({
      userId: actor.id,
      channel: 'web',
      action,
      targetType: 'user',
      targetId: targetId.toString(),
      params,
      ok: true,
      ip,
    });
  }
}

function missingOf(user: UserWithRoles) {
  return missingProfileOf(
    user.roles.map((ur) => ur.role.code as Role),
    { teacher: !!user.teacherProfile, student: !!user.studentProfile },
  );
}

function toUserDto(user: UserWithRoles): UserDto {
  const { notifyEmail, notifyEmailVerifiedAt, notifyLogin } = emailFields(user);
  return {
    id: user.id.toString(),
    email: loginEmail(user),
    fullName: user.fullName,
    phone: user.phone,
    status: user.status,
    roles: user.roles.map((ur) => ur.role.code as Role),
    code: user.studentProfile?.studentCode ?? user.teacherProfile?.teacherCode ?? null,
    className: classNameOf(user.studentProfile?.enrollments[0]?.class) ?? classNameOf(user.teacherProfile?.homeroomClasses[0]) ?? null,
    createdAt: user.createdAt.toISOString(),
    personalEmail: notifyEmail && notifyEmailVerifiedAt ? maskEmail(notifyEmail) : null,
    personalEmailLogin: notifyLogin,
    missingProfile: missingOf(user),
  };
}

// Câu hỏi lại khi khoá người còn việc dạy (bước 52): nói rõ hậu quả cho từng lớp chủ nhiệm và số phân công.
export function lockTeachingMessage(fullName: string, left: { homerooms: { name: string }[]; assignments: number }): string {
  const parts: string[] = [];
  if (left.homerooms.length > 0) {
    const names = left.homerooms.map((c) => c.name).join(', ');
    parts.push(`Lớp ${names} sẽ không có chủ nhiệm hoạt động: ${HOMEROOM_PROBLEM_CONSEQUENCE}`);
  }
  if (left.assignments > 0) parts.push(`${fullName} còn ${left.assignments} phân công giảng dạy đang hiệu lực (nên chuyển phân công cho người khác)`);
  return `${parts.join('. ')}. Cần xác nhận trước khi khoá ${fullName}.`;
}
