import { aggregateStatus, counted, needsReminder, progressOf, type AssigneeState } from './task-rules.js';

const a = (status: AssigneeState['status'], extra: Partial<AssigneeState> = {}): AssigneeState => ({
  status,
  completedAt: status === 'DONE' ? new Date('2026-11-10T03:00:00Z') : null,
  removedAt: null,
  locked: false,
  ...extra,
});

describe('Giao việc nhiều người (bước 37)', () => {
  it('người bị gỡ hoặc đã khoá không tính vào mẫu số', () => {
    const rows = [a('DONE'), a('TODO', { removedAt: new Date() }), a('TODO', { locked: true }), a('IN_PROGRESS')];
    expect(rows.filter(counted)).toHaveLength(2);
    expect(progressOf(rows)).toEqual({ total: 2, done: 1 });
  });

  it('việc thành DONE khi mọi người còn tính đều xong, kể cả còn người đã khoá chưa xong', () => {
    const last = new Date('2026-11-12T08:00:00Z');
    const rows = [a('DONE'), a('DONE', { completedAt: last }), a('TODO', { locked: true }), a('IN_PROGRESS', { removedAt: new Date() })];
    expect(aggregateStatus(rows, 'IN_PROGRESS')).toEqual({ status: 'DONE', completedAt: last });
  });

  it('có người bắt đầu thì IN_PROGRESS, chưa ai bắt đầu thì TODO', () => {
    expect(aggregateStatus([a('TODO'), a('DONE')], 'TODO').status).toBe('IN_PROGRESS');
    expect(aggregateStatus([a('TODO'), a('IN_PROGRESS')], 'TODO').status).toBe('IN_PROGRESS');
    expect(aggregateStatus([a('TODO'), a('TODO')], 'OVERDUE')).toEqual({ status: 'TODO', completedAt: null });
  });

  it('không còn ai tính thì giữ trạng thái cũ', () => {
    expect(aggregateStatus([a('TODO', { locked: true })], 'OVERDUE')).toEqual({ status: 'OVERDUE', completedAt: null });
  });

  it('chỉ nhắc người còn tính và chưa xong', () => {
    expect(needsReminder(a('TODO'))).toBe(true);
    expect(needsReminder(a('IN_PROGRESS'))).toBe(true);
    expect(needsReminder(a('DONE'))).toBe(false);
    expect(needsReminder(a('TODO', { removedAt: new Date() }))).toBe(false);
    expect(needsReminder(a('TODO', { locked: true }))).toBe(false);
  });
});
