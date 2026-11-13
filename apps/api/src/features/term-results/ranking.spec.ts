import {
  classifyLearning,
  DEFAULT_RANKING_RULES,
  parseVerdict,
  relearning,
  retestEligible,
  studentTitle,
  subjectVerdict,
  summerOutcome,
  yearConduct,
  yearOutcome,
  yearVerdict,
  type RankingRules,
  type ResultLevel,
  type ScoreAverageEntry,
  type SubjectResultInput,
} from '@pvh/shared';
import { parseRankingRules } from './ranking-rules.js';

const v = (type: ScoreAverageEntry['type'], verdict: 'PASS' | 'FAIL'): ScoreAverageEntry => ({ type, value: null, verdict, status: 'GRADED' });
const score = (name: string, average: number | null, extra: Partial<SubjectResultInput> = {}): SubjectResultInput => ({
  name,
  gradingType: 'SCORE',
  average,
  verdict: null,
  provisional: false,
  missing: [],
  exempt: false,
  ...extra,
});
const comment = (name: string, verdict: 'PASS' | 'FAIL' | null, extra: Partial<SubjectResultInput> = {}): SubjectResultInput => ({
  name,
  gradingType: 'COMMENT',
  average: null,
  verdict,
  provisional: false,
  missing: [],
  exempt: false,
  ...extra,
});
// 8 môn tính điểm với các ĐTB cho trước + 2 môn nhận xét.
const subjects = (averages: number[], verdicts: ('PASS' | 'FAIL')[] = ['PASS', 'PASS']) => [
  ...averages.map((a, i) => score(`Môn ${i + 1}`, a)),
  ...verdicts.map((x, i) => comment(`Nhận xét ${i + 1}`, x)),
];
const learn = (averages: number[], verdicts?: ('PASS' | 'FAIL')[]) => classifyLearning(subjects(averages, verdicts)).level;

describe('parseVerdict', () => {
  it('nhận Đ/CĐ, có dấu hoặc không, hoa thường', () => {
    for (const t of ['Đ', 'đ', 'D', 'Đạt', 'đạt', 'PASS']) expect(parseVerdict(t)).toEqual({ ok: true, value: 'PASS' });
    for (const t of ['CĐ', 'cđ', 'CD', 'Chưa đạt', 'chua dat', 'FAIL']) expect(parseVerdict(t)).toEqual({ ok: true, value: 'FAIL' });
    expect(parseVerdict('  ')).toEqual({ ok: true, value: null });
    expect(parseVerdict(null)).toEqual({ ok: true, value: null });
  });
  it('từ chối điểm số và chữ lạ', () => {
    expect(parseVerdict('8').ok).toBe(false);
    expect(parseVerdict('Tốt').ok).toBe(false);
  });
});

describe('kết quả học kỳ môn nhận xét (mặc định: 2 lần thường xuyên, mọi lần đều Đạt)', () => {
  const full = [v('THUONG_XUYEN', 'PASS'), v('THUONG_XUYEN', 'PASS'), v('GIUA_KY', 'PASS'), v('CUOI_KY', 'PASS')];

  it('đủ 2 TX + GK + CK, tất cả Đạt → Đạt', () => {
    expect(subjectVerdict(full)).toEqual({ value: 'PASS', provisional: false, missing: [] });
  });
  it('một lần Chưa đạt (kể cả thường xuyên) → Chưa đạt', () => {
    expect(subjectVerdict([v('THUONG_XUYEN', 'FAIL'), ...full.slice(1)]).value).toBe('FAIL');
    expect(subjectVerdict([v('THUONG_XUYEN', 'FAIL')]).value).toBe('FAIL');
  });
  it('thiếu lần đánh giá → chưa đủ dữ liệu, nêu lần còn thiếu', () => {
    const r = subjectVerdict([v('THUONG_XUYEN', 'PASS'), v('GIUA_KY', 'PASS')]);
    expect(r.value).toBeNull();
    expect(r.provisional).toBe(true);
    expect(r.missing).toEqual(['Chưa có đánh giá cuối kỳ', 'Thiếu 1 lần đánh giá thường xuyên (cần 2)']);
  });
  it('vắng cuối kỳ → chờ đánh giá bù; miễn một lần TX → giảm số lần cần', () => {
    expect(subjectVerdict([...full.slice(0, 3), { type: 'CUOI_KY', value: null, status: 'ABSENT' }]).missing).toEqual([
      'Vắng đánh giá cuối kỳ (chờ đánh giá bù)',
    ]);
    expect(subjectVerdict([{ type: 'THUONG_XUYEN', value: null, status: 'EXEMPT' }, ...full.slice(1)]).value).toBe('PASS');
  });
  it('số lần TX không theo số tiết, cấu hình được', () => {
    const rules: RankingRules = { ...DEFAULT_RANKING_RULES, comment: { regularCount: 3, requireAllPass: true } };
    expect(subjectVerdict(full, rules).missing).toEqual(['Thiếu 1 lần đánh giá thường xuyên (cần 3)']);
  });
  it('requireAllPass = false: TX Chưa đạt nhưng cuối kỳ Đạt → Đạt', () => {
    const rules: RankingRules = { ...DEFAULT_RANKING_RULES, comment: { regularCount: 2, requireAllPass: false } };
    expect(subjectVerdict([v('THUONG_XUYEN', 'FAIL'), ...full.slice(1)], rules).value).toBe('PASS');
    expect(subjectVerdict([...full.slice(0, 3), v('CUOI_KY', 'FAIL')], rules).value).toBe('FAIL');
  });
  it('cả năm theo học kỳ II', () => {
    expect(yearVerdict({ value: 'FAIL', provisional: false, missing: [] }).value).toBe('FAIL');
    expect(yearVerdict(null).missing).toEqual(['Chưa có kết quả học kỳ II']);
  });
});

describe('xếp loại kết quả học tập', () => {
  it('Tốt: mọi môn ≥ 6,5, đúng 6 môn ≥ 8,0, nhận xét Đạt hết', () => {
    expect(learn([8, 8, 8, 8, 8, 8, 6.5, 6.5])).toBe('TOT');
  });
  it('chỉ 5 môn ≥ 8,0 → Khá', () => {
    expect(learn([8, 8, 8, 8, 8, 7.9, 6.5, 6.5])).toBe('KHA');
  });
  it('một môn 6,4 (dưới 6,5) → không Tốt', () => {
    expect(learn([9, 9, 9, 9, 9, 9, 9, 6.4])).toBe('KHA');
  });
  it('Tốt nhưng một môn nhận xét Chưa đạt → Đạt', () => {
    expect(learn([9, 9, 9, 9, 9, 9, 9, 9], ['PASS', 'FAIL'])).toBe('DAT');
  });
  it('Khá: mọi môn ≥ 5,0, đúng 6 môn ≥ 6,5', () => {
    expect(learn([6.5, 6.5, 6.5, 6.5, 6.5, 6.5, 5, 5])).toBe('KHA');
    expect(learn([6.5, 6.5, 6.5, 6.5, 6.5, 6.4, 5, 5])).toBe('DAT');
    expect(learn([9, 9, 9, 9, 9, 9, 9, 4.9])).toBe('DAT');
  });
  it('Đạt: đúng 6 môn ≥ 5,0, không môn nào dưới 3,5', () => {
    expect(learn([5, 5, 5, 5, 5, 5, 3.5, 3.5])).toBe('DAT');
    expect(learn([5, 5, 5, 5, 5, 5, 3.5, 3.4])).toBe('CHUA_DAT');
    expect(learn([5, 5, 5, 5, 5, 4.9, 4, 4])).toBe('CHUA_DAT');
  });
  it('hai môn nhận xét Chưa đạt → Chưa đạt', () => {
    expect(learn([9, 9, 9, 9, 9, 9, 9, 9], ['FAIL', 'FAIL'])).toBe('CHUA_DAT');
  });
  it('thiếu dữ liệu → chưa xếp loại, nêu môn và cột còn thiếu', () => {
    const r = classifyLearning([
      score('Toán', 7, { provisional: true, missing: ['Chưa có điểm cuối kỳ'] }),
      score('Văn', null),
      comment('HĐTN-HN', null, { provisional: true, missing: ['Thiếu 1 lần đánh giá thường xuyên (cần 2)'] }),
    ]);
    expect(r.level).toBeNull();
    expect(r.reasons).toEqual(['Toán: Chưa có điểm cuối kỳ', 'Văn: chưa có điểm trung bình', 'HĐTN-HN: Thiếu 1 lần đánh giá thường xuyên (cần 2)']);
  });
  it('môn được miễn cả kỳ không tính', () => {
    expect(classifyLearning([...subjects([8, 8, 8, 8, 8, 8, 7, 7]), score('GDQP', null, { exempt: true })]).level).toBe('TOT');
    expect(classifyLearning([score('GDTC', null, { exempt: true })]).reasons).toEqual(['Chưa có môn học nào để xếp loại']);
  });
});

describe('rèn luyện cả năm (từ học kỳ I và II)', () => {
  const cases: [ResultLevel, ResultLevel, ResultLevel][] = [
    // [HK I, HK II, cả năm]
    ['KHA', 'TOT', 'TOT'],
    ['DAT', 'TOT', 'KHA'],
    ['CHUA_DAT', 'TOT', 'KHA'],
    ['KHA', 'KHA', 'KHA'],
    ['DAT', 'KHA', 'DAT'],
    ['TOT', 'DAT', 'KHA'],
    ['KHA', 'DAT', 'DAT'],
    ['TOT', 'CHUA_DAT', 'CHUA_DAT'],
  ];
  it.each(cases)('HK I %s, HK II %s → %s', (hk1, hk2, year) => expect(yearConduct(hk1, hk2)).toBe(year));
  it('thiếu một học kỳ → chưa có', () => expect(yearConduct('TOT', null)).toBeNull());
});

describe('kết quả cuối năm', () => {
  const base = { learning: 'DAT' as ResultLevel, conduct: 'DAT' as ResultLevel, absences: 45, finalGrade: false };
  it('học tập và rèn luyện từ Đạt, nghỉ đúng 45 buổi → lên lớp', () => {
    expect(yearOutcome(base).outcome).toBe('LEN_LOP');
    expect(yearOutcome({ ...base, finalGrade: true }).outcome).toBe('HOAN_THANH');
  });
  it('nghỉ 46 buổi → ở lại lớp, kể cả khi học tập Tốt', () => {
    expect(yearOutcome({ ...base, learning: 'TOT', conduct: 'TOT', absences: 46 })).toEqual({
      outcome: 'O_LAI_LOP',
      reasons: ['Nghỉ 46 buổi trong năm (quá 45 buổi)'],
    });
  });
  it('rèn luyện Chưa đạt → rèn luyện hè; học tập Chưa đạt → kiểm tra lại; cả hai', () => {
    expect(yearOutcome({ ...base, conduct: 'CHUA_DAT' }).outcome).toBe('REN_LUYEN_HE');
    expect(yearOutcome({ ...base, learning: 'CHUA_DAT' }).outcome).toBe('KIEM_TRA_LAI');
    expect(yearOutcome({ ...base, learning: 'CHUA_DAT', conduct: 'CHUA_DAT' }).outcome).toBe('KIEM_TRA_LAI_REN_LUYEN_HE');
  });
  it('thiếu dữ liệu → chưa có kết quả', () => {
    expect(yearOutcome({ ...base, conduct: null, absences: null })).toEqual({
      outcome: null,
      reasons: ['Chưa có kết quả rèn luyện của cả hai học kỳ', 'Chưa có số buổi nghỉ của cả hai học kỳ'],
    });
  });
});

describe('kiểm tra lại và rèn luyện hè', () => {
  const year = [
    { ...score('Toán', 4.9), subjectId: '1' },
    { ...score('Văn', 5), subjectId: '2' },
    { ...comment('HĐTN', 'FAIL'), subjectId: '3' },
  ];
  it('chỉ môn ĐTB dưới 5,0 hoặc nhận xét Chưa đạt được kiểm tra lại', () => {
    expect(year.map((s) => retestEligible(s))).toEqual([true, false, true]);
  });
  it('điểm kiểm tra lại thay ĐTB cả năm khi xếp loại lại', () => {
    const avgs = Array.from({ length: 6 }, (_, i) => ({ ...score(`M${i}`, 6), subjectId: `m${i}` }));
    const before = classifyLearning([...avgs, year[0]!, year[2]!]);
    expect(before.level).toBe('DAT'); // một môn nhận xét Chưa đạt vẫn Đạt; Toán 4,9 ≥ 3,5
    const all = [...avgs.map((s) => ({ ...s, average: 4 })), year[0]!, year[2]!, { ...comment('GDĐP', 'FAIL'), subjectId: '4' }];
    expect(classifyLearning(all).level).toBe('CHUA_DAT');
    const after = relearning(all, [
      { subjectId: '3', value: null, verdict: 'PASS' },
      { subjectId: 'm0', value: 6, verdict: null },
      { subjectId: 'm1', value: 6, verdict: null },
      { subjectId: 'm2', value: 6, verdict: null },
      { subjectId: 'm3', value: 6, verdict: null },
      { subjectId: 'm4', value: 6, verdict: null },
      { subjectId: 'm5', value: 6, verdict: null },
    ]);
    expect(after.level).toBe('DAT');
  });
  it('phải đạt cả kiểm tra lại và rèn luyện hè mới được lên lớp', () => {
    const both = 'KIEM_TRA_LAI_REN_LUYEN_HE' as const;
    expect(summerOutcome(both, { relearning: 'DAT', summer: 'PASS' }, false).outcome).toBe('LEN_LOP');
    expect(summerOutcome(both, { relearning: 'DAT', summer: 'FAIL' }, false).outcome).toBe('O_LAI_LOP');
    expect(summerOutcome(both, { relearning: 'CHUA_DAT', summer: null }, false).outcome).toBe('O_LAI_LOP');
    expect(summerOutcome(both, { relearning: 'DAT', summer: null }, false)).toEqual({ outcome: both, reasons: ['Chờ kết quả rèn luyện trong hè'] });
    expect(summerOutcome('REN_LUYEN_HE', { relearning: null, summer: 'PASS' }, true).outcome).toBe('HOAN_THANH');
    expect(summerOutcome('LEN_LOP', { relearning: null, summer: 'FAIL' }, false).outcome).toBe('LEN_LOP');
  });
});

describe('danh hiệu', () => {
  const nines = [9, 9, 9, 9, 9, 9, 8];
  it('Xuất sắc: Tốt + Tốt và đúng 6 môn ≥ 9,0', () => {
    expect(studentTitle({ learning: 'TOT', conduct: 'TOT', yearAverages: nines })).toBe('XUAT_SAC');
  });
  it('5 môn ≥ 9,0 → Giỏi', () => {
    expect(studentTitle({ learning: 'TOT', conduct: 'TOT', yearAverages: [9, 9, 9, 9, 9, 8.9, 8] })).toBe('GIOI');
  });
  it('rèn luyện Khá → không có danh hiệu', () => {
    expect(studentTitle({ learning: 'TOT', conduct: 'KHA', yearAverages: nines })).toBeNull();
  });
});

describe('quy tắc lưu trong cấu hình', () => {
  it('giá trị hỏng → mặc định', () => {
    expect(parseRankingRules('{"x":1}')).toEqual(DEFAULT_RANKING_RULES);
    expect(parseRankingRules('không phải JSON')).toEqual(DEFAULT_RANKING_RULES);
    expect(parseRankingRules(null)).toEqual(DEFAULT_RANKING_RULES);
  });
  it('giữ quy tắc hợp lệ', () => {
    const rules = { ...DEFAULT_RANKING_RULES, maxAbsences: 40 };
    expect(parseRankingRules(JSON.stringify(rules))).toEqual(rules);
  });
});
