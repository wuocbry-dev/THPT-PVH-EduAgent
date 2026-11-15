import { Injectable } from '@nestjs/common';
import type { Permission, Role } from '@pvh/shared';
import type { AuthUser } from '../../common/types/auth-user.js';
import type { Prisma, UserStatus } from '../../generated/prisma/client.js';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';

// users → user_roles → roles → role_permissions → permissions
const WITH_PERMISSIONS = {
  roles: {
    include: {
      role: { include: { permissions: { include: { permission: true } } } },
    },
  },
} satisfies Prisma.UserInclude;

type UserWithPermissions = Prisma.UserGetPayload<{
  include: typeof WITH_PERMISSIONS;
}>;

export interface UserCredentials {
  id: string;
  email: string | null;
  passwordHash: string;
  active: boolean;
  status: UserStatus;
}

// Ô đăng nhập nhận email hoặc mã học sinh/giáo viên: có `@` là email, còn lại là mã (không phân biệt hoa thường).
export function normalizeLoginId(identifier: string): { email: string } | { code: string } {
  const value = identifier.trim();
  return value.includes('@') ? { email: value.toLowerCase() } : { code: value.toUpperCase() };
}

// Bước 43 (bổ sung): thư bảo mật (link đặt lại mật khẩu, báo đã đổi mật khẩu) đi tới email đăng nhập VÀ email nhận thông
// báo đã xác minh của nhân sự (khi bàn giao tài khoản, email xác minh mới là hộp thư người dùng cầm). Học sinh: không.
export interface ResetAccount {
  id: string;
  fullName: string;
  telegramChatId: string | null;
  active: boolean;
  addresses: string[];
}

const RESET_SELECT = {
  id: true,
  email: true,
  fullName: true,
  telegramChatId: true,
  status: true,
  notifyEmail: true,
  notifyEmailVerifiedAt: true,
  roles: { select: { role: { select: { code: true } } } },
} as const;

function toResetAccount(u: {
  id: bigint;
  email: string | null;
  fullName: string;
  telegramChatId: string | null;
  status: string;
  notifyEmail: string | null;
  notifyEmailVerifiedAt: Date | null;
  roles: { role: { code: string } }[];
}): ResetAccount {
  const staff = u.roles.some((r) => r.role.code !== 'STUDENT');
  const list = [u.email, staff && u.notifyEmailVerifiedAt ? u.notifyEmail : null].filter((a): a is string => !!a);
  const addresses = [...new Map(list.map((a) => [a.trim().toLowerCase(), a])).values()];
  return { id: u.id.toString(), fullName: u.fullName, telegramChatId: u.telegramChatId, active: u.status === 'ACTIVE', addresses };
}

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  // Tài khoản đang hoạt động kèm vai trò và toàn bộ quyền.
  async findAuthUserByEmail(email: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      include: WITH_PERMISSIONS,
    });
    return toAuthUser(user);
  }

  async findAuthUserById(id: string): Promise<AuthUser | null> {
    const user = await this.prisma.user.findUnique({
      where: { id: BigInt(id) },
      include: WITH_PERMISSIONS,
    });
    return toAuthUser(user);
  }

  // Chỉ dùng cho xác thực: trả kèm password_hash, không bao giờ đưa ra API.
  // Bước 32 (quên mật khẩu bằng mã): chỉ tra mã GIÁO VIÊN, không bao giờ tra bảng học sinh.
  async findTeacherForReset(code: string): Promise<ResetAccount | null> {
    const user = await this.prisma.user.findFirst({ where: { teacherProfile: { teacherCode: code } }, select: RESET_SELECT });
    return user ? toResetAccount(user) : null;
  }

  // Bước 43 (bổ sung): email gõ vào "Quên mật khẩu" là email đăng nhập, HOẶC email nhận thông báo ĐÃ XÁC MINH của nhân sự
  // (email người dùng thật sự cầm khi tài khoản được bàn giao). `notify_email` không UNIQUE nên có thể ra vài tài khoản
  // (tối đa 5); học sinh không bao giờ được tra theo email nhận thông báo (học sinh nhờ giáo viên chủ nhiệm).
  async findForReset(email: string): Promise<ResetAccount[]> {
    const byLogin = await this.prisma.user.findUnique({ where: { email }, select: RESET_SELECT });
    if (byLogin) return [toResetAccount(byLogin)];
    const byNotify = await this.prisma.user.findMany({
      where: { notifyEmail: email, notifyEmailVerifiedAt: { not: null }, roles: { some: { role: { code: { not: 'STUDENT' } } } } },
      select: RESET_SELECT,
      orderBy: { id: 'asc' },
      take: 5,
    });
    return byNotify.map(toResetAccount);
  }

  // Địa chỉ nhận thư bảo mật (đặt lại/đã đổi mật khẩu) của một tài khoản: như `ResetAccount.addresses`.
  async securityContacts(id: string): Promise<ResetAccount | null> {
    const user = await this.prisma.user.findUnique({ where: { id: BigInt(id) }, select: RESET_SELECT });
    return user ? toResetAccount(user) : null;
  }

  async findCredentials(
    where: { email: string } | { code: string } | { id: string },
  ): Promise<UserCredentials | null> {
    // Bổ sung bước 43: email chưa phải email đăng nhập của ai thì thử email cá nhân đã xác minh mà chủ tài khoản đã bật
    // "dùng để đăng nhập" (duy nhất nhờ index một phần). Email đăng nhập luôn được ưu tiên.
    const user =
      (await this.findCredentialRow(where)) ??
      ('email' in where
        ? await this.prisma.user.findFirst({
            where: { notifyEmail: where.email, notifyLogin: true, notifyEmailVerifiedAt: { not: null } },
            select: { id: true, email: true, passwordHash: true, status: true },
          })
        : null);
    if (!user) return null;
    return {
      id: user.id.toString(),
      email: user.email,
      passwordHash: user.passwordHash,
      active: user.status === 'ACTIVE',
      status: user.status,
    };
  }

  private findCredentialRow(where: { email: string } | { code: string } | { id: string }) {
    return this.prisma.user.findFirst({
      where:
        'email' in where
          ? { email: where.email }
          : 'id' in where
            ? { id: BigInt(where.id) }
            : {
                OR: [
                  { studentProfile: { studentCode: where.code } },
                  { teacherProfile: { teacherCode: where.code } },
                ],
              },
      select: { id: true, email: true, passwordHash: true, status: true },
    });
  }

  // Người dùng tự đặt mật khẩu (đổi mật khẩu, đặt lại qua quên mật khẩu): bỏ cờ buộc đổi mật khẩu (bước 36).
  async updatePasswordHash(id: string, passwordHash: string): Promise<void> {
    await this.prisma.user.update({
      where: { id: BigInt(id) },
      data: { passwordHash, mustChangePassword: false },
    });
  }
}

function toAuthUser(user: UserWithPermissions | null): AuthUser | null {
  if (!user || user.status !== 'ACTIVE') return null;

  const roles = user.roles.map((ur) => ur.role);
  const permissions = new Set(
    roles.flatMap((r) => r.permissions.map((rp) => rp.permission.code)),
  );
  return {
    id: user.id.toString(),
    email: user.email,
    fullName: user.fullName,
    roles: roles.map((r) => r.code as Role),
    permissions: [...permissions] as Permission[],
    mustChangePassword: user.mustChangePassword,
  };
}
