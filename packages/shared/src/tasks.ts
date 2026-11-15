import type { Audience } from './announcements.js';
import type { PrivateFileDto } from './files.js';

// Khớp enum TaskStatus / TaskPriority trong ERD / prisma/schema.prisma.
export const TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'DONE', 'OVERDUE'] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

// Trạng thái người dùng được tự đặt. OVERDUE do hệ thống (scheduler, bước 7) đặt; trên giao diện
// việc quá hạn luôn được tính theo due_at.
export const SETTABLE_TASK_STATUSES = ['TODO', 'IN_PROGRESS', 'DONE'] as const;
export type SettableTaskStatus = (typeof SETTABLE_TASK_STATUSES)[number];

export const TASK_STATUS_NAMES: Record<TaskStatus, string> = {
  TODO: 'Chưa làm',
  IN_PROGRESS: 'Đang làm',
  DONE: 'Hoàn thành',
  OVERDUE: 'Quá hạn',
};

export const TASK_PRIORITIES = ['LOW', 'MEDIUM', 'HIGH'] as const;
export type TaskPriority = (typeof TASK_PRIORITIES)[number];

export const TASK_PRIORITY_NAMES: Record<TaskPriority, string> = {
  LOW: 'Thấp',
  MEDIUM: 'Trung bình',
  HIGH: 'Cao',
};

export interface TaskDto {
  id: string;
  title: string;
  description: string | null;
  assigneeId: string;
  assigneeName: string;
  createdById: string;
  createdByName: string;
  priority: TaskPriority;
  status: TaskStatus;
  dueAt: string;
  completedAt: string | null;
  // Chưa DONE mà đã quá due_at (tính khi truy vấn).
  overdue: boolean;
  // Bước 37: số người nhận còn tính (chưa gỡ, tài khoản chưa khoá) và số người đã xong.
  assigneeCount: number;
  doneCount: number;
  // Trạng thái riêng của người xem nếu họ là người nhận; null nếu không phải.
  myStatus: SettableTaskStatus | null;
}

// Bước 37 – chọn người nhận: từng người, cả tổ chuyên môn, mọi giáo viên chủ nhiệm (năm học hiện hành), toàn bộ giáo viên.
// Danh sách chốt lúc giao, chỉ tài khoản đang hoạt động.
export const TASK_GROUPS = ['HOMEROOM', 'ALL_TEACHERS'] as const;
export type TaskGroup = (typeof TASK_GROUPS)[number];
export const TASK_GROUP_NAMES: Record<TaskGroup, string> = {
  HOMEROOM: 'Mọi giáo viên chủ nhiệm',
  ALL_TEACHERS: 'Toàn bộ giáo viên',
};
export const TASK_MAX_ASSIGNEES = 300;

export interface TaskAssigneeSelection {
  userIds?: string[];
  departmentIds?: string[];
  groups?: TaskGroup[];
}

// POST /api/tasks (cần task:assign). `assigneeId` (một người) vẫn nhận để tương thích; có `assignees` thì gộp cả hai.
export interface CreateTaskRequest {
  title: string;
  description?: string | null;
  assigneeId?: string;
  assignees?: TaskAssigneeSelection;
  priority?: TaskPriority;
  dueAt: string;
}

// PATCH /api/tasks/:id (cần task:assign). Đổi `assigneeId` chỉ được khi việc còn đúng một người nhận.
export type UpdateTaskRequest = Partial<Omit<CreateTaskRequest, 'assignees'>>;

// GET /api/tasks/assignee-groups: tổ chuyên môn (kèm số giáo viên đang hoạt động) và nhóm có sẵn.
export interface TaskAssigneeGroupsDto {
  departments: { id: string; name: string; members: number }[];
  groups: { code: TaskGroup; name: string; members: number }[];
}

// GET /api/tasks/:id/assignees (người giao): tiến độ từng người.
export interface TaskAssigneeRowDto {
  userId: string;
  fullName: string;
  status: SettableTaskStatus;
  completedAt: string | null;
  note: string | null;
  // Không còn tính vào mẫu số: người giao gỡ khỏi việc, hoặc tài khoản đã khoá.
  removed: boolean;
  locked: boolean;
  submissions: number;
  lastSubmittedAt: string | null;
}

export interface TaskProgressDto {
  task: TaskDto;
  assignees: TaskAssigneeRowDto[];
  // Lần nhắc gần nhất (nút "Nhắc những người chưa xong", tối đa một lần/ngày).
  lastRemindedAt: string | null;
  // Đã nhắc trong 24 giờ qua (chưa nhắc lại được).
  remindedRecently: boolean;
}

export const TASK_SUBMISSION_MAX_FILES = 5;
export const TASK_SUBMISSION_CONTENT_MAX = 2000;
export const TASK_COMMENT_MAX = 2000;
export const TASK_SUBMISSION_MIME_TYPES = [
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const;

export interface TaskSubmissionDto {
  id: string;
  content: string | null;
  createdAt: string;
  files: PrivateFileDto[];
}

export interface TaskCommentDto {
  id: string;
  body: string;
  authorName: string;
  // true = người xem là người viết.
  mine: boolean;
  // true = tin chung của người giao gửi mọi người nhận.
  broadcast: boolean;
  createdAt: string;
}

// GET /api/tasks/:id/thread?userId= : luồng riêng của một người nhận (bài nộp + bình luận) và tin chung.
export interface TaskThreadDto {
  assignee: { userId: string; fullName: string; status: SettableTaskStatus; note: string | null } | null;
  broadcasts: TaskCommentDto[];
  comments: TaskCommentDto[];
  submissions: TaskSubmissionDto[];
  // Người xem được viết vào luồng này / gửi tin chung không.
  canComment: boolean;
  canBroadcast: boolean;
  canSubmit: boolean;
}

// GET /api/tasks/assignees: nhân sự có thể được giao việc
export interface TaskAssigneeDto {
  id: string;
  fullName: string;
}

// ───────────────────────────── Lịch sự kiện (F15) ─────────────────────────────

export interface EventDto {
  id: string;
  title: string;
  location: string | null;
  startAt: string;
  endAt: string;
  // Bước 20: đối tượng xem. Trang công khai chỉ có sự kiện toàn trường; khối/lớp/chỉ nhân sự chỉ hiện trong cổng.
  audience: Audience;
  gradeLevel: number | null;
  classId: string | null;
  className: string | null;
  // Bước 43: nhắc trước giờ (phút, tối đa 2 mốc) và đánh dấu quan trọng.
  remindOffsets: number[];
  important: boolean;
}

// POST /api/events, PATCH /api/events/:id
export interface SaveEventRequest {
  title: string;
  location?: string | null;
  startAt: string;
  endAt: string;
  audience?: Audience;
  gradeLevel?: number | null;
  classId?: string | null;
  remindOffsets?: number[];
  important?: boolean;
}
