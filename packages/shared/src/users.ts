import type { AccountSlipDto, Gender } from './academic.js';
import type { Permission, Role } from './roles.js';

// PENDING = tài khoản nhập hàng loạt, chờ kích hoạt bằng mã dùng một lần (bước 14).
export const USER_STATUSES = ['ACTIVE', 'LOCKED', 'PENDING'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

export const USER_STATUS_NAMES: Record<UserStatus, string> = {
  ACTIVE: 'Hoạt động',
  LOCKED: 'Đã khóa',
  PENDING: 'Chờ kích hoạt',
};

// GET /api/users
export interface UserDto {
  id: string;
  // Học sinh có thể không có email (đăng nhập bằng mã học sinh).
  email: string | null;
  fullName: string;
  phone: string | null;
  status: UserStatus;
  roles: Role[];
  // Mã học sinh hoặc mã giáo viên (nếu có hồ sơ).
  code: string | null;
  // Lớp của năm học hiện hành (học sinh) hoặc lớp chủ nhiệm (giáo viên).
  className: string | null;
  createdAt: string;
  // Bổ sung bước 43: email cá nhân đã xác minh (che bớt) và đã bật dùng để đăng nhập chưa – để quản trị bật/tắt hộ.
  personalEmail: string | null;
  personalEmailLogin: boolean;
  // Bước 48: có vai trò Giáo viên/Học sinh mà thiếu hồ sơ tương ứng (tài khoản tạo trước khi có luật "hồ sơ + tài khoản").
  missingProfile: ProfileKind | null;
}

export type ProfileKind = 'TEACHER' | 'STUDENT';

// Bước 48: tài khoản thiếu hồ sơ = có vai trò Giáo viên mà không có hồ sơ giáo viên, hoặc vai trò Học sinh mà không có hồ sơ học sinh.
export function missingProfileOf(roles: readonly Role[], has: { teacher: boolean; student: boolean }): ProfileKind | null {
  if (roles.includes('TEACHER') && !has.teacher) return 'TEACHER';
  if (roles.includes('STUDENT') && !has.student) return 'STUDENT';
  return null;
}

export interface UserListDto {
  items: UserDto[];
  total: number;
  page: number;
  pageSize: number;
}

// Hồ sơ giáo viên gửi kèm khi tạo/sửa người dùng có vai trò Giáo viên (bước 48).
export interface TeacherProfileRequest {
  code: string;
  departmentId: string;
  homeroomClassId?: string | null;
}

// POST /api/users – bước 48: không còn mật khẩu ban đầu, không có vai trò Học sinh; có TEACHER thì bắt buộc `teacher`.
export interface CreateUserRequest {
  email: string;
  fullName: string;
  phone?: string | null;
  roles: Role[];
  teacher?: TeacherProfileRequest;
}

// Tài khoản mới ở trạng thái chờ kích hoạt kèm phiếu (đăng nhập bằng mã giáo viên hoặc email).
export interface CreateUserResultDto {
  user: UserDto;
  slip: AccountSlipDto;
}

// PATCH /api/users/:id – thêm Giáo viên cho người chưa có hồ sơ thì bắt buộc `teacher`.
export interface UpdateUserRequest {
  fullName?: string;
  phone?: string | null;
  roles?: Role[];
  teacher?: TeacherProfileRequest;
}

// POST /api/users/:id/profile – bổ sung hồ sơ cho tài khoản thiếu hồ sơ.
export type CompleteProfileRequest =
  | ({ kind: 'TEACHER' } & TeacherProfileRequest)
  | { kind: 'STUDENT'; code: string; classId: string; birthDate?: string | null; gender?: Gender | null };

// Phiếu chỉ có khi tài khoản còn chờ kích hoạt (đã kích hoạt thì không cấp lại mã).
export interface CompleteProfileResultDto {
  user: UserDto;
  slip: AccountSlipDto | null;
}

// GET /api/roles
export interface RoleDto {
  code: Role;
  name: string;
  permissions: Permission[];
}

export interface PermissionDto {
  code: Permission;
  description: string | null;
}

export interface RolesOverviewDto {
  roles: RoleDto[];
  permissions: PermissionDto[];
}

// Bước 52: khoá người đang chủ nhiệm lớp năm hiện hành hoặc còn phân công còn hiệu lực cần gửi lại kèm `confirmTeaching: true`
// (409 mang mã này; giao diện hỏi lại bằng hộp xác nhận nói rõ hậu quả).
export const TEACHING_CONFIRM_REQUIRED = 'TEACHING_CONFIRM_REQUIRED';
