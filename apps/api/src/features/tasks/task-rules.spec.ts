import { counted, countStates, needsReminder, taskSummary, type AssigneeState } from './task-rules.js';

const NOW = new Date('2026-11-11T00:00:00Z');
const FUTURE = new Date('2026-11-20T00:00:00Z');
const PAST = new Date('2026-11-01T00:00:00Z');
const a = (status: AssigneeState['status'], extra: Partial<AssigneeState> = {}): AssigneeState => ({
  status,
  completedAt: status === 'DONE' ? new Date('2026-11-10T03:00:00Z') : null,
  removedAt: null,
  locked: false,
  ...extra,
});
const of = (rows: AssigneeState[], dueAt = FUTURE) => taskSummary(countStates(rows), dueAt, NOW);

describe('Giao việc nhiều người (bước 37)', () => {
  it('người bị gỡ hoặc đã khoá không tính vào mẫu số', () => {
    const rows = [a('DONE'), a('TODO', { removedAt: new Date() }), a('TODO', { locked: true }), a('IN_PROGRESS')];
    expect(rows.filter(counted)).toHaveLength(2);
    expect(of(rows)).toMatchObject({ total: 2, done: 1 });
  });

  it('việc thành DONE khi mọi người còn tính đều xong, kể cả còn người đã khoá chưa xong hay đã qua hạn', () => {
    const last = new Date('2026-11-12T08:00:00Z');
    const rows = [a('DONE'), a('DONE', { completedAt: last }), a('TODO', { locked: true }), a('IN_PROGRESS', { removedAt: new Date() })];
    expect(of(rows)).toMatchObject({ status: 'DONE', completedAt: last });
    expect(of(rows, PAST).status).toBe('DONE');
  });

  it('có người bắt đầu thì IN_PROGRESS, chưa ai bắt đầu thì TODO', () => {
    expect(of([a('TODO'), a('DONE')]).status).toBe('IN_PROGRESS');
    expect(of([a('TODO'), a('IN_PROGRESS')]).status).toBe('IN_PROGRESS');
    expect(of([a('TODO'), a('TODO')])).toMatchObject({ status: 'TODO', completedAt: null });
  });

  it('chưa xong mà quá hạn thì OVERDUE; dời hạn sang tương lai thì tính lại', () => {
    const rows = [a('IN_PROGRESS'), a('DONE')];
    expect(of(rows, PAST)).toMatchObject({ status: 'OVERDUE', completedAt: null });
    expect(of(rows, FUTURE).status).toBe('IN_PROGRESS');
  });

  it('không còn ai tính thì không coi là xong', () => {
    expect(of([a('DONE', { locked: true })])).toMatchObject({ status: 'TODO', completedAt: null, total: 0 });
    expect(of([a('DONE', { locked: true })], PAST).status).toBe('OVERDUE');
  });

  it('chỉ nhắc người còn tính và chưa xong', () => {
    expect(needsReminder(a('TODO'))).toBe(true);
    expect(needsReminder(a('IN_PROGRESS'))).toBe(true);
    expect(needsReminder(a('DONE'))).toBe(false);
    expect(needsReminder(a('TODO', { removedAt: new Date() }))).toBe(false);
    expect(needsReminder(a('TODO', { locked: true }))).toBe(false);
  });
});
