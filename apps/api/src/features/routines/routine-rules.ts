import { ROUTINE_MAX_FAILURES, WEEKDAY_NAMES, type RoutineFrequency, type RoutineScheduleDto } from '@pvh/shared';
import { clockText } from '../../common/utils/clock.js';

// Hàm thuần cho lịch tác vụ định kỳ (bước 38), có unit test ở routine-rules.spec.ts.
// Lịch dạng đơn giản: hằng ngày, hoặc hằng tuần vào một số thứ (1 = Thứ Hai … 7 = Chủ nhật), cùng một giờ HH:mm giờ Việt Nam.

const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)$/;
const VN_OFFSET_MS = 7 * 60 * 60 * 1000; // Việt Nam UTC+7, không có giờ mùa hè
const DAY_MS = 24 * 60 * 60 * 1000;

export interface RoutineSchedule {
  frequency: RoutineFrequency;
  weekdays: number[];
  time: string;
}

// Chuẩn hoá và kiểm tra lịch; sai thì trả lý do tiếng Việt (không ném lỗi).
export function normalizeSchedule(input: RoutineSchedule): { ok: true; schedule: RoutineSchedule } | { ok: false; error: string } {
  if (!TIME_RE.test(input.time)) return { ok: false, error: 'Giờ chạy phải có dạng HH:mm (24 giờ), ví dụ 16:00' };
  if (input.frequency === 'DAILY') return { ok: true, schedule: { frequency: 'DAILY', weekdays: [], time: input.time } };
  const days = [...new Set(input.weekdays)].sort((a, b) => a - b);
  if (days.length === 0) return { ok: false, error: 'Lịch hằng tuần cần ít nhất một thứ trong tuần' };
  if (days.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) return { ok: false, error: 'Thứ trong tuần phải từ 1 (Thứ Hai) đến 7 (Chủ nhật)' };
  // Chọn đủ 7 ngày thì là hằng ngày.
  if (days.length === 7) return { ok: true, schedule: { frequency: 'DAILY', weekdays: [], time: input.time } };
  return { ok: true, schedule: { frequency: 'WEEKLY', weekdays: days, time: input.time } };
}

// Biểu thức cron (phút giờ * * thứ) cho BullMQ, chạy theo múi giờ Việt Nam. Cron: 0 = Chủ nhật.
export function routineCron(schedule: RoutineSchedule): string {
  const [h, m] = schedule.time.split(':').map(Number);
  const dow = schedule.frequency === 'DAILY' ? '*' : schedule.weekdays.map((d) => (d === 7 ? 0 : d)).sort((a, b) => a - b).join(',');
  return `${m} ${h} * * ${dow}`;
}

// Cron cho một giờ HH:mm hằng ngày (bản tin sáng).
export function dailyCron(time: string): string {
  const [h, m] = time.split(':').map(Number);
  return `${m} ${h} * * *`;
}

export function describeSchedule(schedule: RoutineSchedule): string {
  if (schedule.frequency === 'DAILY') return `Hằng ngày lúc ${schedule.time}`;
  const names = schedule.weekdays.map((d) => WEEKDAY_NAMES[d]);
  const weekdaysOnly = schedule.weekdays.join(',') === '1,2,3,4,5';
  return `${weekdaysOnly ? 'Thứ Hai đến Thứ Sáu' : names.join(', ')} hằng tuần lúc ${schedule.time}`;
}

// Thứ trong tuần (1 = Thứ Hai … 7 = Chủ nhật) của một thời điểm theo giờ Việt Nam.
export function vnWeekday(at: Date): number {
  const d = new Date(at.getTime() + VN_OFFSET_MS).getUTCDay();
  return d === 0 ? 7 : d;
}

// Lần chạy kế tiếp sau `now` (không tính đúng `now`).
export function nextRunAt(schedule: RoutineSchedule, now: Date): Date {
  const [h, m] = schedule.time.split(':').map(Number);
  const local = new Date(now.getTime() + VN_OFFSET_MS);
  const midnightLocal = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  for (let i = 0; i <= 7; i++) {
    const candidate = new Date(midnightLocal + i * DAY_MS + (h * 60 + m) * 60_000 - VN_OFFSET_MS);
    if (candidate <= now) continue;
    if (schedule.frequency === 'DAILY' || schedule.weekdays.includes(vnWeekday(candidate))) return candidate;
  }
  throw new Error('Lịch không có ngày chạy');
}

export type RunOutcome = 'ok' | 'error' | 'skipped';

// Sau mỗi lần chạy: thành công đặt lại chuỗi lỗi; lỗi cộng dồn, tới ROUTINE_MAX_FAILURES thì tự tắt;
// bỏ qua (agent tắt, hết hạn mức, chạm trần chi phí chạy tự động) không tính là lỗi của tác vụ.
export function afterRun(failCount: number, outcome: RunOutcome): { failCount: number; disable: boolean } {
  if (outcome === 'ok') return { failCount: 0, disable: false };
  if (outcome === 'skipped') return { failCount, disable: false };
  const next = failCount + 1;
  return { failCount: next, disable: next >= ROUTINE_MAX_FAILURES };
}

export function toScheduleDto(row: { frequency: RoutineFrequency; weekdays: { weekday: number }[]; runTime: Date }): RoutineScheduleDto {
  return { frequency: row.frequency, weekdays: row.frequency === 'DAILY' ? [] : row.weekdays.map((d) => d.weekday).sort((a, b) => a - b), time: clockText(row.runTime)! };
}
