import { describe, expect, it } from 'vitest';
import { leapMonthOf, LunarRangeError, lunarMonthLength, lunarToSolar, solarToLunar } from '@pvh/shared';

// Bước 55 – đối chiếu thuật toán âm lịch (packages/shared/src/lunar.ts) với ngày đã công bố. Nguồn từng ngày ghi ở
// docs/TIEN-DO.md (bước 55): thông báo lịch nghỉ Tết của Chính phủ/Bộ Nội vụ, báo chí, lịch vạn niên của báo Nghệ An,
// Hà Tĩnh, Lâm Đồng.
const iso = (d: { year: number; month: number; day: number }) => `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;

// [năm âm lịch, tháng, ngày, nhuận, ngày dương đã công bố]
const PUBLISHED: [number, number, number, boolean, string, string][] = [
  [2024, 1, 1, false, '2024-02-10', 'Tết Giáp Thìn'],
  [2025, 1, 1, false, '2025-01-29', 'Tết Ất Tỵ (mùng 1 rơi cuối tháng 1 dương lịch)'],
  [2026, 1, 1, false, '2026-02-17', 'Tết Bính Ngọ (Thông báo 9441/TB-BNV)'],
  [2027, 1, 1, false, '2027-02-06', 'Tết Đinh Mùi'],
  [2028, 1, 1, false, '2028-01-26', 'Tết Mậu Thân (mùng 1 rơi cuối tháng 1 dương lịch)'],
  [2029, 1, 1, false, '2029-02-13', 'Tết Kỷ Dậu'],
  [2030, 1, 1, false, '2030-02-02', 'Tết Canh Tuất'],
  [2024, 8, 15, false, '2024-09-17', 'Trung thu 2024'],
  [2025, 8, 15, false, '2025-10-06', 'Trung thu 2025 (năm nhuận tháng 6)'],
  [2026, 8, 15, false, '2026-09-25', 'Trung thu 2026'],
  [2024, 3, 10, false, '2024-04-18', 'Giỗ Tổ Hùng Vương 2024'],
  [2025, 3, 10, false, '2025-04-07', 'Giỗ Tổ Hùng Vương 2025'],
  [2026, 3, 10, false, '2026-04-26', 'Giỗ Tổ Hùng Vương 2026'],
  [2026, 1, 15, false, '2026-03-03', 'Rằm tháng Giêng 2026'],
  [2023, 2, 1, true, '2023-03-22', 'Mùng 1 tháng 2 nhuận Quý Mão'],
  [2025, 6, 1, false, '2025-06-25', 'Mùng 1 tháng 6 (thường) Ất Tỵ'],
  [2025, 6, 1, true, '2025-07-25', 'Mùng 1 tháng 6 nhuận Ất Tỵ'],
  [2028, 5, 1, true, '2028-06-23', 'Mùng 1 tháng 5 nhuận Mậu Thân'],
];

describe('âm lịch: đối chiếu ngày đã công bố', () => {
  it.each(PUBLISHED)('%i-%i-%i nhuận=%s → %s (%s)', (y, m, d, leap, expected) => {
    expect(iso(lunarToSolar(y, m, d, leap))).toBe(expected);
  });

  it.each(PUBLISHED)('đi hai chiều: dương → âm → dương (%i-%i-%i)', (y, m, d, leap, expected) => {
    const [sy, sm, sd] = expected.split('-').map(Number);
    const lunar = solarToLunar(sy, sm, sd);
    expect(lunar).toEqual({ year: y, month: m, day: d, leap });
    expect(iso(lunarToSolar(lunar.year, lunar.month, lunar.day, lunar.leap))).toBe(expected);
  });

  it('dùng múi giờ +7 của Việt Nam (khác Trung Quốc ở Tết 1985, 2007)', () => {
    expect(iso(lunarToSolar(1985, 1, 1))).toBe('1985-01-21');
    expect(iso(lunarToSolar(2007, 1, 1))).toBe('2007-02-17');
  });
});

describe('âm lịch: tháng nhuận', () => {
  it('biết tháng nhuận của năm', () => {
    expect(leapMonthOf(2023)).toBe(2);
    expect(leapMonthOf(2025)).toBe(6);
    expect(leapMonthOf(2028)).toBe(5);
    expect(leapMonthOf(2026)).toBeNull();
    expect(leapMonthOf(2027)).toBeNull();
  });

  it('ngày trong tháng nhuận đổi ra đúng nhãn nhuận', () => {
    expect(solarToLunar(2025, 8, 9)).toEqual({ year: 2025, month: 6, day: 16, leap: true });
    expect(solarToLunar(2025, 8, 23)).toEqual({ year: 2025, month: 7, day: 1, leap: false });
  });

  it('hỏi tháng nhuận không có trong năm → lỗi rõ ràng', () => {
    expect(() => lunarToSolar(2026, 6, 1, true)).toThrow(LunarRangeError);
    expect(() => lunarToSolar(2025, 5, 1, true)).toThrow(/không có tháng 5 nhuận/);
  });
});

describe('âm lịch: biên', () => {
  it('ngày 30 của tháng thiếu → ngày cuối tháng', () => {
    // Tháng Chạp năm Ất Tỵ (2025) chỉ có 29 ngày: 29 tháng Chạp = 16/2/2026, ngày trước Tết Bính Ngọ.
    expect(lunarMonthLength(2025, 12)).toBe(29);
    expect(iso(lunarToSolar(2025, 12, 30))).toBe('2026-02-16');
    expect(iso(lunarToSolar(2025, 12, 29))).toBe('2026-02-16');
  });

  it('tháng 11, 12 âm lịch rơi vào năm dương lịch sau', () => {
    expect(solarToLunar(2026, 1, 20)).toEqual({ year: 2025, month: 12, day: 2, leap: false });
  });

  it('ngoài khoảng 1900–2100 → lỗi, không đoán', () => {
    expect(() => solarToLunar(1899, 12, 31)).toThrow(LunarRangeError);
    expect(() => lunarToSolar(2101, 1, 1)).toThrow(LunarRangeError);
    expect(() => lunarToSolar(2026, 13, 1)).toThrow(LunarRangeError);
    expect(() => lunarToSolar(2026, 1, 31)).toThrow(LunarRangeError);
  });

  it('cả khoảng 1900–2100 đổi hai chiều khớp (mùng 1 và rằm mỗi tháng)', () => {
    for (let y = 1901; y <= 2099; y++) {
      for (let m = 1; m <= 12; m++) {
        for (const leap of leapMonthOf(y) === m ? [false, true] : [false]) {
          for (const d of [1, 15]) {
            const s = lunarToSolar(y, m, d, leap);
            expect(solarToLunar(s.year, s.month, s.day)).toEqual({ year: y, month: m, day: d, leap });
          }
        }
      }
    }
  });
});
