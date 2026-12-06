import type {
  ClassDto,
  CompleteProfileRequest,
  CompleteProfileResultDto,
  CreateUserRequest,
  CreateUserResultDto,
  DepartmentDto,
  Permission,
  Role,
  RoleDto,
  RolesOverviewDto,
  UpdateUserRequest,
  UserDto,
  UserListDto,
  UserStatus,
} from "@pvh/shared";
import { api } from "@/shared/lib/api-client";

export interface UserFilters {
  q: string;
  status: UserStatus | "";
  role: Role | "";
  classId: string;
  // Bước 48: chỉ tài khoản có vai trò Giáo viên/Học sinh mà thiếu hồ sơ.
  missingProfile: boolean;
  page: number;
}

export const USERS_PAGE_SIZE = 10;

export function listUsers(filters: UserFilters) {
  const params = new URLSearchParams({ page: String(filters.page), pageSize: String(USERS_PAGE_SIZE) });
  if (filters.q) params.set("q", filters.q);
  if (filters.status) params.set("status", filters.status);
  if (filters.role) params.set("role", filters.role);
  if (filters.classId) params.set("classId", filters.classId);
  if (filters.missingProfile) params.set("missingProfile", "true");
  return api<UserListDto>(`/users?${params}`);
}

export function createUser(body: CreateUserRequest) {
  return api<CreateUserResultDto>("/users", { method: "POST", body: JSON.stringify(body) });
}

export function updateUser(id: string, body: UpdateUserRequest) {
  return api<UserDto>(`/users/${id}`, { method: "PATCH", body: JSON.stringify(body) });
}

export function completeProfile(id: string, body: CompleteProfileRequest) {
  return api<CompleteProfileResultDto>(`/users/${id}/profile`, { method: "POST", body: JSON.stringify(body) });
}

// Bước 52: khoá người còn chủ nhiệm/phân công còn hiệu lực → 409 TEACHING_CONFIRM_REQUIRED; hỏi lại rồi gửi `confirmTeaching`.
export function setUserStatus(id: string, status: UserStatus, confirmTeaching?: boolean) {
  return api<UserDto>(`/users/${id}/status`, { method: "PATCH", body: JSON.stringify({ status, ...(confirmTeaching ? { confirmTeaching } : {}) }) });
}

export function resetUserPassword(id: string, newPassword: string) {
  return api<void>(`/users/${id}/reset-password`, { method: "POST", body: JSON.stringify({ newPassword }) });
}

export function getRoles() {
  return api<RolesOverviewDto>("/roles");
}

export function updateRolePermissions(role: Role, permissions: Permission[]) {
  return api<RoleDto>(`/roles/${role}/permissions`, { method: "PUT", body: JSON.stringify({ permissions }) });
}

// Lớp của năm học hiện hành, để lọc danh sách người dùng theo lớp (và chọn lớp chủ nhiệm/lớp học khi nhập hồ sơ).
export function listClassOptions() {
  return api<ClassDto[]>("/academic/classes");
}

// Tổ chuyên môn, để chọn khi nhập hồ sơ giáo viên (bước 48).
export function listDepartmentOptions() {
  return api<DepartmentDto[]>("/academic/departments");
}
