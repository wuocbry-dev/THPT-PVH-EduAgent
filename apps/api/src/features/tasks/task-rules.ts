import type { SettableTaskStatus, TaskStatus } from '@pvh/shared';

// Hàm thuần của việc giao nhiều người (bước 37).
// Trạng thái chung của việc KHÔNG lưu ở CSDL: luôn tính từ trạng thái riêng của người nhận và hạn (như view v_tasks).

export interface AssigneeState {
  status: SettableTaskStatus;
  completedAt: Date | null;
  removedAt: Date | null;
  // Tài khoản không còn hoạt động (khoá, chờ kích hoạt).
  locked: boolean;
}

// Số người nhận còn tính theo trạng thái (một dòng mỗi trạng thái, vd. kết quả groupBy).
export interface StatusCount {
  status: SettableTaskStatus;
  count: number;
  lastCompletedAt: Date | null;
}

export interface TaskSummary {
  status: TaskStatus;
  completedAt: Date | null;
  total: number;
  done: number;
}

// Người nhận còn tính vào mẫu số: chưa bị gỡ khỏi việc, tài khoản còn hoạt động.
export const counted = (a: Pick<AssigneeState, 'removedAt' | 'locked'>): boolean => !a.removedAt && !a.locked;

export function countStates(rows: AssigneeState[]): StatusCount[] {
  return rows.filter(counted).map((a) => ({ status: a.status, count: 1, lastCompletedAt: a.completedAt }));
}

// Trạng thái chung của việc:
//   - mọi người nhận còn tính đều xong → DONE (thời điểm xong = người xong sau cùng);
//   - chưa xong mà đã quá hạn → OVERDUE;
//   - có người đang làm hoặc đã xong → IN_PROGRESS; còn lại (kể cả không còn ai tính) → TODO.
export function taskSummary(counts: StatusCount[], dueAt: Date, now = new Date()): TaskSummary {
  const sum = (rows: StatusCount[]) => rows.reduce((s, c) => s + c.count, 0);
  const total = sum(counts);
  const finished = counts.filter((c) => c.status === 'DONE');
  const done = sum(finished);
  if (total > 0 && done === total) {
    const last = Math.max(...finished.map((c) => c.lastCompletedAt?.getTime() ?? 0));
    return { status: 'DONE', completedAt: new Date(last), total, done };
  }
  const started = counts.some((c) => c.status !== 'TODO' && c.count > 0);
  return { status: dueAt < now ? 'OVERDUE' : started ? 'IN_PROGRESS' : 'TODO', completedAt: null, total, done };
}

// Người được nhắc: còn tính và chưa xong.
export const needsReminder = (a: AssigneeState): boolean => counted(a) && a.status !== 'DONE';
