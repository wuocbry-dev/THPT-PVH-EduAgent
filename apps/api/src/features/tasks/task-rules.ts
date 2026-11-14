import type { SettableTaskStatus, TaskStatus } from '@pvh/shared';

// Hàm thuần của việc giao nhiều người (bước 37).

export interface AssigneeState {
  status: SettableTaskStatus;
  completedAt: Date | null;
  removedAt: Date | null;
  // Tài khoản không còn hoạt động (khoá, chờ kích hoạt).
  locked: boolean;
}

// Người nhận còn tính vào mẫu số: chưa bị gỡ khỏi việc, tài khoản còn hoạt động.
export const counted = (a: Pick<AssigneeState, 'removedAt' | 'locked'>): boolean => !a.removedAt && !a.locked;

export function progressOf(rows: AssigneeState[]): { total: number; done: number } {
  const live = rows.filter(counted);
  return { total: live.length, done: live.filter((a) => a.status === 'DONE').length };
}

// Trạng thái chung của việc từ trạng thái riêng của người nhận còn tính:
//   - mọi người đều xong → DONE (thời điểm xong = người xong sau cùng);
//   - có người đang làm hoặc đã xong → IN_PROGRESS; còn lại TODO.
// OVERDUE do bộ lập lịch đặt (quét hạn), không tính ở đây. Không còn ai tính thì giữ nguyên trạng thái cũ.
export function aggregateStatus(rows: AssigneeState[], previous: TaskStatus): { status: TaskStatus; completedAt: Date | null } {
  const live = rows.filter(counted);
  if (live.length === 0) return { status: previous, completedAt: null };
  if (live.every((a) => a.status === 'DONE')) {
    const times = live.map((a) => a.completedAt?.getTime() ?? 0);
    const last = Math.max(...times);
    return { status: 'DONE', completedAt: last > 0 ? new Date(last) : new Date() };
  }
  const started = live.some((a) => a.status !== 'TODO');
  return { status: started ? 'IN_PROGRESS' : 'TODO', completedAt: null };
}

// Người được nhắc: còn tính và chưa xong.
export const needsReminder = (a: AssigneeState): boolean => counted(a) && a.status !== 'DONE';
