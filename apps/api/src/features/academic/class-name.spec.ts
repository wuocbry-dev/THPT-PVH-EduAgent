import { className, classSection } from './class-name.js';

describe('tên lớp = số khối + phần sau', () => {
  it.each([
    ['10A1', 10, 'A1'],
    [' 10  Toán ', 10, ' Toán'],
    ['10A1 CLC', 10, 'A1 CLC'],
    ['12.3', 12, '.3'],
  ])('%s khối %i', (name, level, section) => {
    expect(classSection(name, level)).toBe(section);
    expect(className({ section, grade: { level } })).toBe(name.trim().replace(/\s+/g, ' '));
  });

  it.each([['A1', 10], ['11A1', 10], ['10', 10], ['10 ', 10], ['Chuyên Toán', 10]])('từ chối %s ở khối %i', (name, level) => {
    expect(() => classSection(name, level)).toThrow(/bắt đầu bằng số khối 10/);
  });
});
