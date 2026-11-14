import { describe, expect, it } from 'vitest';
import { afterRun, dailyCron, describeSchedule, nextRunAt, normalizeSchedule, routineCron, vnWeekday } from './routine-rules.js';

const vn = (local: string) => new Date(`${local}+07:00`);

describe('lịch tác vụ định kỳ', () => {
  it('kiểm tra và chuẩn hoá lịch', () => {
    expect(normalizeSchedule({ frequency: 'WEEKLY', weekdays: [5, 1, 5], time: '16:00' })).toEqual({
      ok: true,
      schedule: { frequency: 'WEEKLY', weekdays: [1, 5], time: '16:00' },
    });
    expect(normalizeSchedule({ frequency: 'DAILY', weekdays: [3], time: '07:30' })).toEqual({
      ok: true,
      schedule: { frequency: 'DAILY', weekdays: [], time: '07:30' },
    });
    // Đủ 7 ngày = hằng ngày.
    expect(normalizeSchedule({ frequency: 'WEEKLY', weekdays: [1, 2, 3, 4, 5, 6, 7], time: '06:00' })).toMatchObject({ ok: true, schedule: { frequency: 'DAILY' } });
    expect(normalizeSchedule({ frequency: 'WEEKLY', weekdays: [], time: '16:00' })).toMatchObject({ ok: false });
    expect(normalizeSchedule({ frequency: 'WEEKLY', weekdays: [0], time: '16:00' })).toMatchObject({ ok: false });
    expect(normalizeSchedule({ frequency: 'WEEKLY', weekdays: [8], time: '16:00' })).toMatchObject({ ok: false });
    expect(normalizeSchedule({ frequency: 'DAILY', weekdays: [], time: '24:00' })).toMatchObject({ ok: false });
    expect(normalizeSchedule({ frequency: 'DAILY', weekdays: [], time: '7:00' })).toMatchObject({ ok: false });
  });

  it('cron theo giờ Việt Nam; Chủ nhật = 0', () => {
    expect(routineCron({ frequency: 'WEEKLY', weekdays: [5], time: '16:00' })).toBe('0 16 * * 5');
    expect(routineCron({ frequency: 'WEEKLY', weekdays: [1, 7], time: '07:05' })).toBe('5 7 * * 0,1');
    expect(routineCron({ frequency: 'DAILY', weekdays: [], time: '06:30' })).toBe('30 6 * * *');
    expect(dailyCron('06:30')).toBe('30 6 * * *');
  });

  it('mô tả lịch bằng tiếng Việt', () => {
    expect(describeSchedule({ frequency: 'WEEKLY', weekdays: [5], time: '16:00' })).toBe('Thứ Sáu hằng tuần lúc 16:00');
    expect(describeSchedule({ frequency: 'WEEKLY', weekdays: [1, 3], time: '07:00' })).toBe('Thứ Hai, Thứ Tư hằng tuần lúc 07:00');
    expect(describeSchedule({ frequency: 'WEEKLY', weekdays: [1, 2, 3, 4, 5], time: '07:00' })).toBe('Thứ Hai đến Thứ Sáu hằng tuần lúc 07:00');
    expect(describeSchedule({ frequency: 'DAILY', weekdays: [], time: '06:30' })).toBe('Hằng ngày lúc 06:30');
  });

  it('thứ trong tuần theo giờ Việt Nam (23:30 UTC Chủ nhật đã là Thứ Hai ở Việt Nam)', () => {
    expect(vnWeekday(vn('2026-11-16T08:00:00'))).toBe(1);
    expect(vnWeekday(vn('2026-11-22T08:00:00'))).toBe(7);
    expect(vnWeekday(new Date('2026-11-22T23:30:00Z'))).toBe(1);
  });

  it('lần chạy kế tiếp', () => {
    const friday16 = { frequency: 'WEEKLY' as const, weekdays: [5], time: '16:00' };
    // 14/11/2026 là Thứ Bảy; thứ Sáu kế là 20/11.
    expect(nextRunAt(friday16, vn('2026-11-14T10:00:00')).toISOString()).toBe(vn('2026-11-20T16:00:00').toISOString());
    // Đúng thứ Sáu nhưng đã qua giờ: tuần sau.
    expect(nextRunAt(friday16, vn('2026-11-20T16:00:00')).toISOString()).toBe(vn('2026-11-27T16:00:00').toISOString());
    // Đúng thứ Sáu, trước giờ: hôm nay.
    expect(nextRunAt(friday16, vn('2026-11-20T15:59:00')).toISOString()).toBe(vn('2026-11-20T16:00:00').toISOString());
    const daily = { frequency: 'DAILY' as const, weekdays: [], time: '06:30' };
    expect(nextRunAt(daily, vn('2026-11-14T07:00:00')).toISOString()).toBe(vn('2026-11-15T06:30:00').toISOString());
  });
});

describe('tự tắt sau lỗi lặp', () => {
  it('thành công đặt lại, lỗi cộng dồn, lần thứ 3 tự tắt; bỏ qua không tính là lỗi', () => {
    expect(afterRun(2, 'ok')).toEqual({ failCount: 0, disable: false });
    expect(afterRun(0, 'error')).toEqual({ failCount: 1, disable: false });
    expect(afterRun(1, 'error')).toEqual({ failCount: 2, disable: false });
    expect(afterRun(2, 'error')).toEqual({ failCount: 3, disable: true });
    expect(afterRun(2, 'skipped')).toEqual({ failCount: 2, disable: false });
  });
});
