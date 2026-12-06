import { describe, expect, it } from 'vitest';
import {
  addIsoDays,
  builtinOccasion,
  type CustomOccasionInput,
  lunarOccasionDate,
  nextOccurrence,
  occasionsBetween,
  SOCIAL_MOTIF_INFO,
  SOCIAL_MOTIFS,
  VN_OCCASION_KEYS,
  VN_OCCASIONS,
} from '@pvh/shared';

const dateOf = (list: ReturnType<typeof occasionsBetween>, key: string) => list.filter((o) => o.key === key).map((o) => o.date);

describe('bảng dịp có sẵn', () => {
  it('khoá duy nhất, hoạ tiết hợp lệ, dịp trang trọng chỉ dùng hoạ tiết trang nhã', () => {
    expect(new Set(VN_OCCASION_KEYS).size).toBe(VN_OCCASIONS.length);
    for (const o of VN_OCCASIONS) {
      expect(SOCIAL_MOTIFS).toContain(o.motif);
      if (o.tone === 'solemn') expect(SOCIAL_MOTIF_INFO[o.motif].solemn, o.key).toBe(true);
      if (o.calendar === 'relative') expect(builtinOccasion(o.relativeTo!), o.key).toBeDefined();
      else expect(o.month && o.day, o.key).toBeTruthy();
    }
  });

  it('27/7 và Giỗ Tổ là dịp trang trọng', () => {
    expect(builtinOccasion('war_invalids_martyrs')?.tone).toBe('solemn');
    expect(builtinOccasion('hung_kings')?.tone).toBe('solemn');
  });
});

describe('occasionsBetween', () => {
  it('dịp dương, âm, tương đối của vài năm', () => {
    const list = occasionsBetween('2026-01-01', '2028-12-31', [], { includeDisabled: true });
    expect(dateOf(list, 'lunar_new_year')).toEqual(['2026-02-17', '2027-02-06', '2028-01-26']);
    expect(dateOf(list, 'lunar_new_year_eve')).toEqual(['2026-02-16', '2027-02-05', '2028-01-25']);
    expect(dateOf(list, 'mid_autumn')[0]).toBe('2026-09-25');
    expect(dateOf(list, 'hung_kings')[0]).toBe('2026-04-26');
    expect(dateOf(list, 'teachers_day')).toEqual(['2026-11-20', '2027-11-20', '2028-11-20']);
    const tet = list.find((o) => o.key === 'lunar_new_year');
    expect(tet?.lunarLabel).toBe('1/1 âm lịch');
    expect(list.find((o) => o.key === 'teachers_day')?.lunarLabel).toBeNull();
  });

  it('qua năm: khoảng tháng 12 → tháng 2 có Tết của năm sau (Giao thừa mặc định tắt)', () => {
    const list = occasionsBetween('2026-12-15', '2027-02-10');
    expect(list.map((o) => o.key)).toEqual(['army_day', 'new_year', 'student_day', 'party_founding', 'lunar_new_year']);
    expect(list.at(-1)?.date).toBe('2027-02-06');
  });

  it('mặc định chỉ dịp đang bật; bật/tắt theo cài đặt của trường', () => {
    const def = occasionsBetween('2026-01-01', '2026-12-31');
    expect(def.some((o) => o.key === 'childrens_day')).toBe(false);
    expect(def.some((o) => o.key === 'teachers_day')).toBe(true);
    const custom = occasionsBetween('2026-01-01', '2026-12-31', [], { overrides: { childrens_day: true, teachers_day: false } });
    expect(custom.some((o) => o.key === 'childrens_day')).toBe(true);
    expect(custom.some((o) => o.key === 'teachers_day')).toBe(false);
    const all = occasionsBetween('2026-01-01', '2026-12-31', [], { overrides: { teachers_day: false }, includeDisabled: true });
    expect(all.find((o) => o.key === 'teachers_day')?.enabled).toBe(false);
  });

  it('trùng ngày: sắp theo tên', () => {
    const c: CustomOccasionInput = { id: '7', title: 'A – Hội trại', calendar: 'SOLAR', month: 3, day: 26, year: null, tone: 'celebrate', motif: 'youth', enabled: true };
    const list = occasionsBetween('2026-03-26', '2026-03-26', [c]);
    expect(list.map((o) => o.name)).toEqual(['A – Hội trại', 'Ngày thành lập Đoàn TNCS Hồ Chí Minh']);
  });

  it('dịp riêng lặp hằng năm, âm lịch, một lần', () => {
    const custom: CustomOccasionInput[] = [
      { id: '1', title: 'Ngày truyền thống trường', calendar: 'SOLAR', month: 10, day: 15, year: null, tone: 'celebrate', motif: 'book', enabled: true },
      { id: '2', title: 'Giỗ thầy hiệu trưởng đầu tiên', calendar: 'LUNAR', month: 7, day: 20, year: null, tone: 'solemn', motif: 'remembrance', enabled: true },
      { id: '3', title: 'Kỳ thi tốt nghiệp THPT 2027', calendar: 'SOLAR', month: 6, day: 11, year: 2027, tone: 'celebrate', motif: 'graduation', enabled: true },
      { id: '4', title: 'Dịp đang tắt', calendar: 'SOLAR', month: 5, day: 5, year: null, tone: 'celebrate', motif: 'generic', enabled: false },
    ];
    const list = occasionsBetween('2026-01-01', '2027-12-31', custom);
    expect(dateOf(list, 'custom:1')).toEqual(['2026-10-15', '2027-10-15']);
    expect(dateOf(list, 'custom:2')).toEqual([lunarOccasionDate(2026, 7, 20), lunarOccasionDate(2027, 7, 20)]);
    expect(dateOf(list, 'custom:3')).toEqual(['2027-06-11']);
    expect(dateOf(list, 'custom:4')).toEqual([]);
    const c2 = list.find((o) => o.key === 'custom:2');
    expect(c2).toMatchObject({ custom: true, customId: '2', calendar: 'lunar', lunarLabel: '20/7 âm lịch', tone: 'solemn' });
  });

  it('29/2 ở năm không nhuận → 28/2', () => {
    const c: CustomOccasionInput = { id: '9', title: 'Ngày 29/2', calendar: 'SOLAR', month: 2, day: 29, year: null, tone: 'celebrate', motif: 'generic', enabled: true };
    expect(dateOf(occasionsBetween('2027-01-01', '2028-12-31', [c]), 'custom:9')).toEqual(['2027-02-28', '2028-02-29']);
  });
});

describe('nextOccurrence', () => {
  it('lần kế tiếp tính cả hôm nay, qua năm', () => {
    expect(nextOccurrence(builtinOccasion('teachers_day')!, '2026-11-20')?.date).toBe('2026-11-20');
    expect(nextOccurrence(builtinOccasion('teachers_day')!, '2026-11-21')?.date).toBe('2027-11-20');
    expect(nextOccurrence(builtinOccasion('lunar_new_year')!, '2026-12-07')?.date).toBe('2027-02-06');
    // dịp đang tắt vẫn tính được ngày (để hiện ở danh sách quản lý)
    expect(nextOccurrence(builtinOccasion('childrens_day')!, '2026-12-07')?.date).toBe('2027-06-01');
  });

  it('dịp một lần đã qua → null', () => {
    const c: CustomOccasionInput = { id: '3', title: 'Thi 2026', calendar: 'SOLAR', month: 6, day: 11, year: 2026, tone: 'celebrate', motif: 'graduation', enabled: false };
    expect(nextOccurrence(c, '2026-12-07')).toBeNull();
    expect(addIsoDays('2026-12-31', 1)).toBe('2027-01-01');
  });
});
