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
  async findTeacherForReset(code: string): Promise<{ id: string; email: string | null; fullName: string; telegramChatId: string | null; active: boolean } | null> {
    const user = await this.prisma.user.findFirst({
      where: { teacherProfile: { teacherCode: code } },
      select: { id: true, email: true, fullName: true, telegramChatId: true, status: true },
    });
    return user ? { id: user.id.toString(), email: user.email, fullName: user.fullName, telegramChatId: user.telegramChatId, active: user.status === 'ACTIVE' } : null;
  }

  async findForReset(email: string): Promise<{ id: string; email: string | null; fullName: string; telegramChatId: string | null; active: boolean } | null> {
    const user = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true, email: true, fullName: true, telegramChatId: true, status: true },
    });
    return user ? { id: user.id.toString(), email: user.email, fullName: user.fullName, telegramChatId: user.telegramChatId, active: user.status === 'ACTIVE' } : null;
  }

  async findCredentials(
    where: { email: string } | { code: string } | { id: string },
  ): Promise<UserCredentials | null> {
    const user = await this.prisma.user.findFirst({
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
    if (!user) return null;
    return {
      id: user.id.toString(),
      email: user.email,
      passwordHash: user.passwordHash,
      active: user.status === 'ACTIVE',
      status: user.status,
    };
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
