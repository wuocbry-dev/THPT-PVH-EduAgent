import { DEFAULT_SCORE_FORMULA, regularGap, regularGapLine, requiredRegularCount, SCHOOL_WEEKS_PER_YEAR } from '@pvh/shared';
import { decideScoreAccess } from './score-access.js';

// Bước 53: luật xem điểm ở một chỗ (scoreAccess → decideScoreAccess).
describe('decideScoreAccess', () => {
  const none = { canEnter: false, canReadAll: false, canManage: false, covers: false, homeroom: false, self: false };
  const teacher = { ...none, canEnter: true };
  const principal = { ...none, canReadAll: true, canManage: true };

  it('giáo viên bộ môn: đúng lớp–môn–kỳ được phân công (cả nháp); môn khác, lớp khác → không', () => {
    expect(decideScoreAccess({ ...teacher, covers: true, kind: 'pair' })).toEqual({ view: 'TEACHER', publishedOnly: false });
    expect(decideScoreAccess({ ...teacher, kind: 'pair' })).toBeNull();
    expect(decideScoreAccess({ ...teacher, kind: 'class' })).toBeNull();
    expect(decideScoreAccess({ ...teacher, kind: 'student' })).toBeNull();
  });

  it('chủ nhiệm: mọi môn của lớp mình, chỉ đã công bố; môn mình dạy vẫn xem cả nháp', () => {
    expect(decideScoreAccess({ ...teacher, homeroom: true, kind: 'pair' })).toEqual({ view: 'HOMEROOM', publishedOnly: true });
    expect(decideScoreAccess({ ...teacher, homeroom: true, kind: 'class' })).toEqual({ view: 'HOMEROOM', publishedOnly: true });
    expect(decideScoreAccess({ ...teacher, homeroom: true, kind: 'student' })).toEqual({ view: 'HOMEROOM', publishedOnly: true });
    expect(decideScoreAccess({ ...teacher, homeroom: true, covers: true, kind: 'pair' })).toEqual({ view: 'TEACHER', publishedOnly: false });
    // Bảng nhập điểm chỉ nhận TEACHER/PRINCIPAL: chủ nhiệm không mở bảng nhập môn khác.
    expect(decideScoreAccess({ ...teacher, homeroom: true, kind: 'pair' }, { views: ['TEACHER', 'PRINCIPAL'] })).toBeNull();
  });

  it('BGH xem toàn trường; assessment:manage chỉ được tính khi bật manageReads', () => {
    expect(decideScoreAccess({ ...principal, kind: 'pair' })).toEqual({ view: 'PRINCIPAL', publishedOnly: false });
    expect(decideScoreAccess({ ...principal, kind: 'student' })).toEqual({ view: 'PRINCIPAL', publishedOnly: false });
    expect(decideScoreAccess({ ...none, canManage: true, kind: 'pair' })).toBeNull();
    expect(decideScoreAccess({ ...none, canManage: true, kind: 'pair' }, { manageReads: true })).toEqual({ view: 'PRINCIPAL', publishedOnly: false });
  });

  it('học sinh: chỉ của mình, chỉ đã công bố; quản trị: không gì cả', () => {
    expect(decideScoreAccess({ ...none, self: true, kind: 'student' })).toEqual({ view: 'SELF', publishedOnly: true });
    expect(decideScoreAccess({ ...none, self: true, kind: 'student' }, { views: ['PRINCIPAL', 'HOMEROOM'] })).toBeNull();
    expect(decideScoreAccess({ ...none, kind: 'student' })).toBeNull();
    for (const kind of ['pair', 'class', 'student'] as const) expect(decideScoreAccess({ ...none, kind })).toBeNull();
  });
});

describe('nhắc cột thường xuyên theo TT22 (requiredRegularCount + regularGap)', () => {
  it('mốc theo tiết/tuần trùng mốc TT22 theo tiết/năm (35 tuần): 35 → 2, 70 → 3, trên 70 → 4', () => {
    expect(SCHOOL_WEEKS_PER_YEAR).toBe(35);
    expect([1, 2, 3].map((n) => [n * SCHOOL_WEEKS_PER_YEAR, requiredRegularCount(DEFAULT_SCORE_FORMULA, n)])).toEqual([
      [35, 2],
      [70, 3],
      [105, 4],
    ]);
    expect(requiredRegularCount(DEFAULT_SCORE_FORMULA, null)).toBe(4); // chưa rõ số tiết → mức cao nhất
  });

  it('câu nhắc: đủ thì không thiếu; môn nhận xét ghi rõ cả số cột theo TT22 và số xếp loại đang tính', () => {
    expect(regularGap(DEFAULT_SCORE_FORMULA, 2, 2)).toEqual({ present: 2, required: 3, missing: 1, text: 'Cột thường xuyên học kỳ này: 2/3' });
    expect(regularGap(DEFAULT_SCORE_FORMULA, 1, 3).missing).toBe(0);
    const gdtc = regularGap(DEFAULT_SCORE_FORMULA, 2, 1, { ruleCount: 2 });
    expect(gdtc.text).toBe('Cột thường xuyên học kỳ này: 1/3 (theo TT22 cần 3 cột; xếp loại hiện tính tối thiểu 2)');
    expect(regularGapLine('Toán', regularGap(DEFAULT_SCORE_FORMULA, 3, 3))).toBe('Toán: còn thiếu 1 cột thường xuyên');
    expect(regularGapLine('Toán', regularGap(DEFAULT_SCORE_FORMULA, 1, 2))).toBeNull();
    expect(regularGapLine('Giáo dục thể chất', gdtc, { ruleCount: 2 })).toBe(
      'Giáo dục thể chất: còn thiếu 2 cột thường xuyên (theo TT22 cần 3 cột; xếp loại hiện tính tối thiểu 2)',
    );
  });
});
