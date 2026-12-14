// Bước 57 – hàm thuần của mục "Khối lớp" (@pvh/shared/public-grades.ts).
import {
  compareClassNames,
  defaultGradeLevel,
  GRADE_NO_CLASS_NOTE,
  gradeOpeningNote,
  parseGradeLevel,
  PUBLIC_SESSION_LABELS,
} from '@pvh/shared';

describe('gradeOpeningNote', () => {
  it('chỉ có khối 10: đoán năm mở khối 11, 12', () => {
    expect(gradeOpeningNote(11, '2026–2027', [10])).toBe('Khối 11 bắt đầu từ năm học 2027–2028');
    expect(gradeOpeningNote(12, '2026-2027', [10])).toBe('Khối 12 bắt đầu từ năm học 2028–2029');
  });

  it('có khối 10, 11: khối 12 mở năm sau', () => {
    expect(gradeOpeningNote(12, '2027–2028', [10, 11, 10])).toBe('Khối 12 bắt đầu từ năm học 2028–2029');
  });

  it('khối đã có lớp → null', () => {
    expect(gradeOpeningNote(10, '2026–2027', [10])).toBeNull();
    expect(gradeOpeningNote(11, '2028–2029', [10, 11, 12])).toBeNull();
  });

  it('không có năm hiện hành hoặc chưa có lớp nào → câu dự phòng', () => {
    expect(gradeOpeningNote(10, null, [])).toBe(GRADE_NO_CLASS_NOTE);
    expect(gradeOpeningNote(11, null, [10])).toBe(GRADE_NO_CLASS_NOTE);
    expect(gradeOpeningNote(11, '2026–2027', [])).toBe(GRADE_NO_CLASS_NOTE);
  });

  it('tên năm lạ → câu dự phòng', () => {
    expect(gradeOpeningNote(11, 'Năm học mới', [10])).toBe(GRADE_NO_CLASS_NOTE);
    expect(gradeOpeningNote(11, '2026–2028', [10])).toBe(GRADE_NO_CLASS_NOTE);
  });

  it('khối không liền nhau hoặc khối cần báo thấp hơn khối đang có → câu dự phòng', () => {
    expect(gradeOpeningNote(11, '2026–2027', [10, 12])).toBe(GRADE_NO_CLASS_NOTE);
    expect(gradeOpeningNote(10, '2026–2027', [11, 12])).toBe(GRADE_NO_CLASS_NOTE);
    expect(gradeOpeningNote(12, '2026–2027', [11])).toBe(GRADE_NO_CLASS_NOTE);
  });
});

describe('compareClassNames', () => {
  it('sắp tên lớp tự nhiên', () => {
    expect(['10A10', '10A2', '10a1', '11A1', '10A3'].sort(compareClassNames)).toEqual(['10a1', '10A2', '10A3', '10A10', '11A1']);
  });
});

describe('parseGradeLevel', () => {
  it('chỉ nhận đúng 10, 11, 12', () => {
    expect(parseGradeLevel('10')).toBe(10);
    expect(parseGradeLevel(['12', '11'])).toBe(12);
    for (const bad of ['9', '13', '1O', ' 10', '10.0', '', undefined, null, 10]) expect(parseGradeLevel(bad)).toBeNull();
  });
});

describe('defaultGradeLevel và tên buổi học', () => {
  it('khối nhỏ nhất đang có lớp, không có thì 10', () => {
    expect(defaultGradeLevel([{ level: 10, classCount: 0 }, { level: 11, classCount: 3 }, { level: 12, classCount: 2 }])).toBe(11);
    expect(defaultGradeLevel([])).toBe(10);
    expect(defaultGradeLevel(null)).toBe(10);
  });

  it('buổi học bằng chữ tiếng Việt ngắn', () => {
    expect(PUBLIC_SESSION_LABELS).toEqual({ MORNING: 'Sáng', AFTERNOON: 'Chiều', BOTH: 'Cả ngày' });
  });
});
