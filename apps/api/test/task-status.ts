import { TASK_STATUSES, type TaskStatus } from '@pvh/shared';
import type { PrismaService } from '../src/infrastructure/database/prisma.service.js';
import { taskStatusWhere } from '../src/features/tasks/task-where.js';

// Trạng thái chung của việc không lưu ở CSDL: hỏi lại bằng chính điều kiện lọc mà ứng dụng dùng.
export async function taskStatusOf(prisma: PrismaService, id: bigint): Promise<TaskStatus | null> {
  const now = new Date();
  for (const status of TASK_STATUSES) {
    if ((await prisma.task.count({ where: { AND: [{ id }, taskStatusWhere(status, now)] } })) > 0) return status;
  }
  return null;
}

// Dữ liệu tạo một việc giao cho một người; việc đã quá hạn thì lùi giờ giao về trước hạn (CHECK due_at > created_at).
export const taskFor = <T extends { dueAt: Date }>(userId: bigint, data: T) => ({
  ...data,
  createdAt: new Date(Math.min(Date.now(), data.dueAt.getTime() - 24 * 3_600_000)),
  assignees: { create: { userId } },
});
