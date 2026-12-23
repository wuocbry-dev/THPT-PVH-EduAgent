import type { TaskStatus } from '@pvh/shared';
import type { Prisma } from '../../generated/prisma/client.js';

// Điều kiện truy vấn theo trạng thái chung của việc (đồng bộ với taskSummary ở task-rules.ts): trạng thái không lưu ở CSDL
// nên mọi chỗ lọc "đã xong", "chưa xong", "quá hạn" dùng các hàm này.

// Người nhận còn tính: chưa bị gỡ, tài khoản còn hoạt động.
export const COUNTED = { removedAt: null, user: { status: 'ACTIVE' } } as const satisfies Prisma.TaskAssigneeWhereInput;
// Người nhận còn tính mà chưa xong.
export const PENDING_ASSIGNEE = { ...COUNTED, status: { not: 'DONE' } } as const satisfies Prisma.TaskAssigneeWhereInput;

export const TASK_DONE = { assignees: { some: COUNTED, none: PENDING_ASSIGNEE } } satisfies Prisma.TaskWhereInput;
export const TASK_OPEN = { NOT: TASK_DONE } satisfies Prisma.TaskWhereInput;

export function taskStatusWhere(status: TaskStatus, now = new Date()): Prisma.TaskWhereInput {
  if (status === 'DONE') return TASK_DONE;
  if (status === 'OVERDUE') return { ...TASK_OPEN, dueAt: { lt: now } };
  const started: Prisma.TaskAssigneeWhereInput = { ...COUNTED, status: { not: 'TODO' } };
  return { ...TASK_OPEN, dueAt: { gte: now }, assignees: status === 'IN_PROGRESS' ? { some: started } : { none: started } };
}
