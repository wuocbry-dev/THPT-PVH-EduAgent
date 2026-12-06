import { pickSemester, vnDateOf } from '@pvh/shared';

// Bước 52: "học kỳ hiện tại" ở một chỗ (pickSemester), ngày theo giờ Việt Nam.
describe('pickSemester', () => {
  const HK1 = { id: '1', startDate: '2026-09-05', endDate: '2027-01-17' };
  const HK2 = { id: '2', startDate: '2027-01-18', endDate: '2027-05-31' };
  const year = [HK2, HK1]; // thứ tự đầu vào không quan trọng

  it('trong kỳ → học kỳ chứa ngày đó (kể cả ngày đầu/cuối kỳ)', () => {
    expect(pickSemester(year, '2026-12-06')?.id).toBe('1');
    expect(pickSemester(year, '2027-01-17')?.id).toBe('1');
    expect(pickSemester(year, '2027-01-18')?.id).toBe('2');
    expect(pickSemester(year, '2027-05-31')?.id).toBe('2');
  });

  it('giữa hai kỳ → học kỳ sắp tới gần nhất', () => {
    const gap = [
      { id: '1', startDate: '2026-09-05', endDate: '2027-01-10' },
      { id: '2', startDate: '2027-01-20', endDate: '2027-05-31' },
    ];
    expect(pickSemester(gap, '2027-01-15')?.id).toBe('2');
  });

  it('trước kỳ I → kỳ I; sau kỳ II → kỳ cuối', () => {
    expect(pickSemester(year, '2026-08-20')?.id).toBe('1');
    expect(pickSemester(year, '2027-07-01')?.id).toBe('2');
  });

  it('năm không có học kỳ → null', () => {
    expect(pickSemester([], '2026-12-06')).toBeNull();
  });

  it('"hôm nay" theo giờ Việt Nam: 00:30 ngày đầu học kỳ II ở Việt Nam (UTC còn là hôm trước) đã là học kỳ II', () => {
    const now = new Date('2027-01-17T17:30:00Z'); // = 00:30 ngày 18/01/2027 giờ Việt Nam
    expect(now.toISOString().slice(0, 10)).toBe('2027-01-17');
    expect(vnDateOf(now)).toBe('2027-01-18');
    expect(pickSemester(year, vnDateOf(now))?.id).toBe('2');
    // 23:59 ngày cuối học kỳ I giờ Việt Nam vẫn là học kỳ I.
    expect(pickSemester(year, vnDateOf(new Date('2027-01-17T16:59:00Z')))?.id).toBe('1');
  });
});
