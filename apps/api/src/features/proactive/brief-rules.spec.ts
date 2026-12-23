import { describe, expect, it } from 'vitest';
import {
  briefCounts,
  briefProfile,
  briefSkipReason,
  buildBrief,
  claudeSections,
  parseHolidays,
  resolveBriefPref,
  scoreSections,
  type BriefFacts,
} from './brief-rules.js';
import { clockValue } from '../../common/utils/clock.js';

const DAY = '2026-11-16'; // Thứ Hai
const at = (hhmm: string) => new Date(`${DAY}T${hhmm}:00+07:00`).toISOString();

const principal = (over: Partial<NonNullable<BriefFacts['principal']>> = {}): BriefFacts => ({
  profile: 'principal',
  day: DAY,
  events: [{ title: 'Họp hội đồng', startAt: at('14:00'), location: 'Phòng họp' }],
  principal: {
    pendingReview: 3,
    scheduledToday: [{ title: 'Lễ khai giảng', at: at('08:00') }],
    overdueTasks: 2,
    openAlerts: 1,
    pendingAdjustments: 4,
    upcomingOccasions: null,
    ...over,
  },
});

const teacher = (over: Partial<NonNullable<BriefFacts['teacher']>> = {}): BriefFacts => ({
  profile: 'teacher',
  day: DAY,
  events: [],
  teacher: {
    periods: [
      { period: 3, className: '10A1', subjectName: 'Toán', roomName: 'P.101', fixedName: null },
      { period: 1, className: '10A2', subjectName: 'Toán', roomName: null, fixedName: null },
    ],
    tasksOverdue: [{ title: 'Nộp kế hoạch tổ', dueAt: at('07:00') }],
    tasksDueSoon: [{ title: 'Báo cáo tuần', dueAt: at('17:00') }],
    unreadAnnouncements: 2,
    scoreDeadlines: [{ name: 'Toán · TOAN10-GK1', deadline: at('23:00') }],
    ...over,
  },
});

const admin: BriefFacts = {
  profile: 'admin',
  day: DAY,
  events: [],
  admin: {
    services: [
      { name: 'PostgreSQL', status: 'UP' },
      { name: 'Redis', status: 'DOWN' },
    ],
    backup: { enabled: true, lastStatus: 'FAILED', lastAt: at('02:00'), lastSuccessAt: null, stale: true },
    errors24h: 7,
    blockedEntries: 1,
    failedLogins24h: 12,
  },
};

describe('vai trò và cài đặt bản tin', () => {
  it('chọn mẫu theo vai trò cao nhất; biên tập, thủ thư, học sinh không có bản tin', () => {
    expect(briefProfile(['TEACHER', 'PRINCIPAL'])).toBe('principal');
    expect(briefProfile(['ADMIN'])).toBe('admin');
    expect(briefProfile(['TEACHER'])).toBe('teacher');
    expect(briefProfile(['EDITOR'])).toBeNull();
    expect(briefProfile(['LIBRARIAN'])).toBeNull();
    expect(briefProfile(['STUDENT'])).toBeNull();
  });

  it('mặc định: BGH, ADMIN bật lúc 06:30; giáo viên tắt; người dùng tự chọn thì theo lựa chọn', () => {
    expect(resolveBriefPref('principal', null)).toMatchObject({ enabled: true, isDefault: true, time: '06:30', channel: 'auto' });
    expect(resolveBriefPref('admin', null).enabled).toBe(true);
    expect(resolveBriefPref('teacher', null).enabled).toBe(false);
    expect(resolveBriefPref('teacher', { enabled: true, sendTime: clockValue('05:45')!, channel: 'web', lastSentOn: null })).toMatchObject({
      enabled: true,
      isDefault: false,
      time: '05:45',
      channel: 'web',
    });
    expect(resolveBriefPref('principal', { enabled: false, sendTime: clockValue('06:30')!, channel: 'auto', lastSentOn: null }).enabled).toBe(false);
    // Dòng chỉ dùng để giữ chỗ gửi (enabled rỗng) vẫn theo mặc định.
    expect(resolveBriefPref('admin', { enabled: null, sendTime: clockValue('06:30')!, channel: 'auto', lastSentOn: new Date() }).isDefault).toBe(true);
    expect(resolveBriefPref(null, null).enabled).toBe(false);
  });
});

describe('ngày gửi và chống gửi trùng', () => {
  const holidays = parseHolidays('01/01/2027, 20/11/2026 ,sai-dang');

  it('đọc danh sách ngày nghỉ dd/mm/yyyy, bỏ mục sai dạng', () => {
    expect([...holidays].sort()).toEqual(['2026-11-20', '2027-01-01']);
    expect(parseHolidays('').size).toBe(0);
  });

  it('không gửi Chủ nhật, ngày nghỉ, hoặc khi đã gửi trong ngày', () => {
    expect(briefSkipReason({ day: DAY, weekday: 1, holidays, lastSentOn: null })).toBeNull();
    expect(briefSkipReason({ day: '2026-11-22', weekday: 7, holidays, lastSentOn: null })).toBe('sunday');
    expect(briefSkipReason({ day: '2026-11-20', weekday: 5, holidays, lastSentOn: null })).toBe('holiday');
    expect(briefSkipReason({ day: DAY, weekday: 1, holidays, lastSentOn: DAY })).toBe('already_sent');
    expect(briefSkipReason({ day: DAY, weekday: 1, holidays, lastSentOn: '2026-11-14' })).toBeNull();
  });
});

describe('buildBrief', () => {
  it('BGH: bài chờ duyệt/hẹn giờ, việc quá hạn, cảnh báo, sự kiện; điều chỉnh điểm chỉ số lượng', () => {
    const brief = buildBrief(principal(), 'web');
    expect(brief.title).toBe('Bản tin sáng 16/11/2026');
    expect(brief.sections.map((s) => s.key)).toEqual(['posts', 'tasks', 'alerts', 'adjustments', 'events']);
    expect(brief.text).toContain('3 bài đang chờ duyệt');
    expect(brief.text).toContain('08:00 – Lễ khai giảng');
    expect(brief.text).toContain('2 việc quá hạn chưa xong trong trường');
    expect(brief.text).toContain('1 cảnh báo hệ thống đang mở');
    expect(brief.text).toContain('4 đề nghị điều chỉnh điểm đang chờ duyệt');
    expect(brief.text).toContain('14:00 – Họp hội đồng (Phòng họp)');
    expect(briefCounts(brief)).toEqual({ posts: 4, tasks: 2, alerts: 1, adjustments: 4, events: 1 });
  });

  it('mục không có quyền (null) bị bỏ hẳn, không hiện "0"', () => {
    const brief = buildBrief(principal({ pendingReview: null, scheduledToday: null, openAlerts: null, pendingAdjustments: null }), 'web');
    expect(brief.sections.map((s) => s.key)).toEqual(['tasks', 'events']);
  });

  it('BGH rỗng: vẫn có bản tin, nói rõ không có việc', () => {
    const brief = buildBrief({ ...principal({ pendingReview: 0, scheduledToday: [], overdueTasks: 0, openAlerts: 0, pendingAdjustments: 0 }), events: [] }, 'telegram');
    expect(brief.text).toContain('Không có bài chờ duyệt');
    expect(brief.text).toContain('Không có việc quá hạn');
    expect(brief.text).toContain('Không có cảnh báo hệ thống');
    expect(brief.sections.some((s) => s.key === 'adjustments' || s.key === 'events')).toBe(false);
  });

  it('giáo viên: tiết dạy theo thứ tự tiết, việc quá hạn/sắp hạn, thông báo chưa đọc, hạn nhập điểm', () => {
    const brief = buildBrief(teacher(), 'web');
    expect(brief.sections.map((s) => s.key)).toEqual(['timetable', 'tasks', 'announcements', 'scoreDeadlines']);
    const periods = brief.sections[0].items;
    expect(periods[0]).toBe('Tiết 1: Toán – 10A2');
    expect(periods[1]).toBe('Tiết 3: Toán – 10A1 (P.101)');
    expect(brief.text).toContain('Quá hạn: Nộp kế hoạch tổ');
    expect(brief.text).toContain('Sắp đến hạn: Báo cáo tuần');
    expect(brief.text).toContain('2 thông báo chưa đọc');
    expect(brief.text).toContain('Toán · TOAN10-GK1: hạn');
    // Không có mục nào của BGH hay ADMIN.
    expect(brief.text).not.toMatch(/chờ duyệt|cảnh báo hệ thống|điều chỉnh điểm|Sao lưu|Dịch vụ/);
  });

  it('giáo viên rỗng: không tiết, không việc; không quyền nhập điểm thì không có mục hạn nhập', () => {
    const brief = buildBrief(teacher({ periods: [], tasksOverdue: [], tasksDueSoon: [], unreadAnnouncements: 0, scoreDeadlines: null }), 'web');
    expect(brief.text).toContain('Hôm nay không có tiết dạy');
    expect(brief.text).toContain('Không có việc sắp đến hạn');
    expect(brief.text).toContain('Đã đọc hết thông báo');
    expect(brief.sections.some((s) => s.key === 'scoreDeadlines')).toBe(false);
  });

  it('Telegram: mục liên quan điểm chỉ ghi số lượng kèm "xem trên web", không tên đợt', () => {
    const tg = buildBrief(teacher(), 'telegram');
    expect(tg.text).toContain('Có 1 đợt sắp hết hạn nhập điểm – xem trên web');
    expect(tg.text).not.toContain('TOAN10-GK1');
    const bgh = buildBrief(principal(), 'telegram');
    expect(bgh.text).toContain('Có 4 đề nghị điều chỉnh điểm đang chờ duyệt – xem trên web');
  });

  it('phần đưa cho Claude không có mục liên quan điểm', () => {
    for (const brief of [buildBrief(teacher(), 'web'), buildBrief(principal(), 'web')]) {
      const keys = claudeSections(brief).map((s) => s.key);
      expect(keys).not.toContain('scoreDeadlines');
      expect(keys).not.toContain('adjustments');
      expect(scoreSections(brief).length).toBe(1);
    }
  });

  it('ADMIN: dịch vụ ngừng, sao lưu lỗi, lỗi 24 giờ, tài khoản bị chặn', () => {
    const brief = buildBrief(admin, 'web');
    expect(brief.sections.map((s) => s.key)).toEqual(['services', 'backup', 'errors', 'security']);
    expect(brief.text).toContain('Redis đang ngừng');
    expect(brief.text).not.toContain('PostgreSQL đang ngừng');
    expect(brief.text).toContain('Lần sao lưu gần nhất bị lỗi');
    expect(brief.text).toContain('7 lỗi máy chủ');
    expect(brief.text).toContain('1 tài khoản/IP đang bị chặn tạm');
    expect(brief.text).toContain('12 lần đăng nhập sai trong 24 giờ');
  });

  it('ADMIN ổn định: mọi dịch vụ bình thường, sao lưu thành công', () => {
    const brief = buildBrief(
      {
        ...admin,
        admin: {
          services: [{ name: 'PostgreSQL', status: 'UP' }],
          backup: { enabled: true, lastStatus: 'SUCCESS', lastAt: at('02:00'), lastSuccessAt: at('02:05'), stale: false },
          errors24h: 0,
          blockedEntries: 0,
          failedLogins24h: 0,
        },
      },
      'web',
    );
    expect(brief.text).toContain('Mọi dịch vụ hoạt động bình thường');
    expect(brief.text).toContain('Sao lưu gần nhất thành công lúc');
    expect(brief.text).toContain('Không có lỗi máy chủ');
    expect(brief.text).toContain('Không có tài khoản bị chặn do nhập sai');
  });

  it('danh sách dài được cắt còn 5 mục kèm "… và N mục khác"', () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ title: `Việc ${i + 1}`, dueAt: at('17:00') }));
    const brief = buildBrief(teacher({ tasksOverdue: [], tasksDueSoon: many }), 'web');
    const items = brief.sections.find((s) => s.key === 'tasks')!.items;
    expect(items).toHaveLength(6);
    expect(items[5]).toBe('… và 3 mục khác');
    expect(brief.sections.find((s) => s.key === 'tasks')!.count).toBe(8);
  });
});
