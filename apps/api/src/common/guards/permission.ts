import { ForbiddenException } from '@nestjs/common';
import type { Permission } from '@pvh/shared';
import type { AuthUser } from '../types/auth-user.js';

export function can(user: AuthUser, permission: Permission): boolean {
  return user.permissions.includes(permission);
}

// Bước 41: tài khoản chỉ là học sinh (không kiêm vai trò nhân sự nào).
export const isStudentOnly = (user: AuthUser): boolean => user.roles.includes('STUDENT') && user.roles.every((r) => r === 'STUDENT');

// Kiểm tra quyền phía server. Mọi service và mọi agent tool đều gọi hàm này,
// không để LLM tự quyết định quyền.
export function assertPermission(user: AuthUser, permission: Permission): void {
  if (!can(user, permission)) {
    throw new ForbiddenException(
      `Tài khoản ${user.fullName} không có quyền ${permission}`,
    );
  }
}
