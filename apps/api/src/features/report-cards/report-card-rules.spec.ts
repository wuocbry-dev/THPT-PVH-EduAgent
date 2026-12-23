import { ackLabel, ackSentence, classifyLearning, DEFAULT_RANKING_RULES, DEFAULT_SCORE_FORMULA, subjectAverage } from '@pvh/shared';
import { buildReportCard, cardContent, cleanPlainText, type BuildCardInput, type CardFact } from './report-card-rules.js';

const MATH = { id: 'm', name: 'Toán', gradingType: 'SCORE' as const, periodsPerWeek: 2 };
const PE = { id: 'p', name: 'Giáo dục thể chất', gradingType: 'COMMENT' as const, periodsPerWeek: 2 };
const fact = (subjectId: string, type: CardFact['type'], testDate: string, value: number | null, extra: Partial<CardFact> = {}): CardFact => ({
  subjectId,
  type,
  testDate,
  value,
  verdict: null,
  status: 'GRADED',
  ...extra,
});

const base = (over: Partial<BuildCardInput> = {}): BuildCardInput => ({
  header: { schoolName: 'THPT Phan Văn Hớn', authorityLine: '', showMotto: true },
  period: { id: '1', name: 'Đợt 2', kind: 'MID', fromDate: '2026-10-16', toDate: '2026-11-30' },
  schoolYearName: '2026-2027',
  semesterName: 'Học kỳ I',
  student: { id: '9', code: 'HS1', fullName: 'Nguyễn Văn A' },
  className: '10A1',
  homeroomName: 'Trần Thị B',
  subjects: [MATH, PE],
  facts: [],
  formula: DEFAULT_SCORE_FORMULA,
  rules: DEFAULT_RANKING_RULES,
  official: { absences: { excused: 1, unexcused: 0 }, conduct: 'TOT', comment: 'Ngoan' },
  ...over,
});

describe('buildReportCard (bước 53)', () => {
  it('đợt 2: cột thường xuyên chỉ hiện điểm trong khoảng đợt, nhưng TB tạm tính mọi điểm đã công bố ≤ cuối đợt (không bỏ sót đợt 1)', () => {
    const facts = [
      fact('m', 'THUONG_XUYEN', '2026-10-01', 6), // đợt 1
      fact('m', 'THUONG_XUYEN', '2026-11-10', 8), // đợt 2
      fact('m', 'GIUA_KY', '2026-11-05', 7),
      fact('m', 'THUONG_XUYEN', '2026-12-10', 2), // sau cuối đợt: bỏ
    ];
    const card = buildReportCard(base({ facts }));
    const math = card.subjects.find((s) => s.subjectId === 'm')!;
    expect(math.tx.map((c) => c.text)).toEqual(['8']);
    expect(math.gk.map((c) => c.text)).toEqual(['7']);
    expect(math.ck).toEqual([]);
    // (6 + 8 + 2×7) / 4 = 7,0 – đúng subjectAverage trên các điểm ≤ cuối đợt.
    expect(math.average).toBe(subjectAverage(facts.slice(0, 3), 2).value);
    expect(math.average).toBe(7);
    expect(math.provisional).toBe(true);
    expect(card.provisional).toBe(true);
  });

  it('đủ cả ba loại điểm: TB tạm ra đúng subjectAverage', () => {
    const facts = [
      fact('m', 'THUONG_XUYEN', '2026-10-20', 9),
      fact('m', 'THUONG_XUYEN', '2026-10-25', 7),
      fact('m', 'THUONG_XUYEN', '2026-11-01', 8),
      fact('m', 'GIUA_KY', '2026-11-05', 6.5),
      fact('m', 'CUOI_KY', '2026-11-25', 7.25),
    ];
    const card = buildReportCard(base({ facts }));
    expect(card.subjects[0]!.average).toBe(subjectAverage(facts, 2).value);
  });

  it('môn nhận xét Đ/CĐ, vắng có lý do, miễn; KQHT tạm trống kèm lý do khi môn chưa có điểm', () => {
    const facts = [
      fact('p', 'THUONG_XUYEN', '2026-10-20', null, { verdict: 'PASS' }),
      fact('p', 'THUONG_XUYEN', '2026-10-21', null, { verdict: null, status: 'ABSENT' }),
    ];
    const card = buildReportCard(base({ facts }));
    const pe = card.subjects.find((s) => s.subjectId === 'p')!;
    expect(pe.tx.map((c) => c.text)).toEqual(['Đ', 'Vắng (có lý do)']);
    expect(pe.verdict).toBe('PASS');
    expect(card.learning).toBeNull();
    expect(card.learningReasons.join(' ')).toMatch(/Toán: chưa có điểm đã công bố/);

    const fail = buildReportCard(base({ facts: [fact('p', 'GIUA_KY', '2026-11-01', null, { verdict: 'FAIL' })] }));
    expect(fail.subjects.find((s) => s.subjectId === 'p')!.verdict).toBe('FAIL');

    const exempt = buildReportCard(base({ subjects: [MATH], facts: [fact('m', 'GIUA_KY', '2026-11-01', null, { status: 'EXEMPT' })] }));
    expect(exempt.subjects[0]).toMatchObject({ exempt: true, gk: [{ text: 'Miễn', date: '2026-11-01' }] });
  });

  it('KQHT tạm theo classifyLearning trên các TB tạm khi đủ môn', () => {
    const facts = [fact('m', 'THUONG_XUYEN', '2026-10-20', 9), fact('m', 'GIUA_KY', '2026-11-01', 9), fact('p', 'THUONG_XUYEN', '2026-10-20', null, { verdict: 'PASS' })];
    const card = buildReportCard(base({ facts }));
    const expected = classifyLearning(
      [
        { name: 'Toán', gradingType: 'SCORE', average: 9, verdict: null, provisional: false, missing: [], exempt: false },
        { name: 'Giáo dục thể chất', gradingType: 'COMMENT', average: null, verdict: 'PASS', provisional: false, missing: [], exempt: false },
      ],
      DEFAULT_RANKING_RULES,
    );
    expect(expected.level).not.toBeNull();
    expect(card.learning).toBe(expected.level);
    expect(card.learningReasons).toEqual([]);
    expect(card.conduct).toBe('TOT');
    expect(card.absences).toEqual({ excused: 1, unexcused: 0 });
  });

  it('đợt cuối kỳ: ĐTB, KQHT, KQRL, nghỉ lấy từ tổng kết chính thức', () => {
    const card = buildReportCard(
      base({
        period: { id: '2', name: 'Cuối kỳ I', kind: 'TERM', fromDate: '2026-12-01', toDate: '2027-01-17' },
        facts: [fact('m', 'CUOI_KY', '2027-01-05', 5)],
        official: {
          absences: { excused: 2, unexcused: 1 },
          conduct: 'KHA',
          learning: 'DAT',
          learningReasons: [],
          comment: 'Cần cố gắng',
          subjects: new Map([['m', { average: 6.4, verdict: null }]]),
        },
      }),
    );
    expect(card.provisional).toBe(false);
    expect(card.subjects[0]).toMatchObject({ average: 6.4, ck: [{ text: '5', date: '2027-01-05' }] });
    expect(card).toMatchObject({ learning: 'DAT', conduct: 'KHA', comment: 'Cần cố gắng', absences: { excused: 2, unexcused: 1 } });
  });

  it('em chuyển lớp: điểm ở lớp cũ (cùng học kỳ) vẫn lên phiếu ở lớp mới vì facts đi theo học sinh', () => {
    const card = buildReportCard(base({ className: '10A2', facts: [fact('m', 'GIUA_KY', '2026-11-01', 8)] }));
    expect(card.className).toBe('10A2');
    expect(card.subjects[0]!.gk[0]!.text).toBe('8');
  });
});

describe('cardContent, ackSentence, cleanPlainText', () => {
  it('nội dung phiếu: đổi đầu phiếu không tính là thay đổi; đổi điểm, thêm lần vắng thì có', () => {
    const gk = fact('m', 'GIUA_KY', '2026-11-01', 8);
    const card = buildReportCard(base({ facts: [gk] }));
    expect(cardContent({ ...card, header: { schoolName: 'Khác', authorityLine: 'SỞ GD&ĐT', showMotto: false } })).toEqual(cardContent(card));
    expect(cardContent(buildReportCard(base({ facts: [{ ...gk, value: 8.5 }] })))).not.toEqual(cardContent(card));
    const absent = fact('m', 'THUONG_XUYEN', '2026-11-02', null, { status: 'ABSENT' });
    expect(cardContent(buildReportCard(base({ facts: [gk, absent] })))).not.toEqual(cardContent(card));
  });

  it('nội dung phiếu theo đúng cột của một phiên bản: điểm thường xuyên theo thứ tự ngày, môn nhận xét ghi 1/0 ở cột giữa kỳ', () => {
    const card = buildReportCard(
      base({
        facts: [
          fact('m', 'THUONG_XUYEN', '2026-11-10', 7.25),
          fact('m', 'THUONG_XUYEN', '2026-10-20', 10),
          fact('m', 'THUONG_XUYEN', '2026-10-25', null, { status: 'ABSENT' }),
          fact('p', 'THUONG_XUYEN', '2026-10-20', null, { verdict: 'PASS' }),
          fact('p', 'GIUA_KY', '2026-11-01', null, { verdict: 'FAIL' }),
        ],
      }),
    );
    const [math, pe] = cardContent(card).subjects;
    expect(math).toMatchObject({ subjectId: 'm', regular: [{ value: 10, verdict: null }, { value: 7.25, verdict: null }], mid: null, final: null });
    expect(pe).toMatchObject({ subjectId: 'p', regular: [{ value: null, verdict: 'PASS' }], mid: 0, final: null, average: null, verdict: 'FAIL' });
  });

  it('câu xác nhận theo giờ Việt Nam; dòng GVCN thấy ghi rõ là xác nhận từ tài khoản của em', () => {
    const ackedAt = '2026-11-28T12:34:00Z'; // 19:34 thứ Bảy 28/11/2026 giờ Việt Nam
    expect(ackSentence({ ackedAt, relation: 'MOTHER', studentName: 'Nguyễn Văn A', className: '10A1', periodName: 'Đợt 1' })).toBe(
      'Thứ Bảy 19:34 28-11-2026, Tôi là MẸ của học sinh Nguyễn Văn A lớp 10A1 đã xem phiếu liên lạc Đợt 1. Cảm ơn GVCN lớp 10A1.',
    );
    expect(ackSentence({ ackedAt: '2026-11-29T17:05:00Z', relation: 'STUDENT', studentName: 'Nguyễn Văn A', className: '10A1', periodName: 'Đợt 1' })).toMatch(
      /^Thứ Hai 00:05 30-11-2026, Tôi là HỌC SINH Nguyễn Văn A lớp 10A1/,
    );
    expect(ackLabel({ relation: 'MOTHER', ackedAt })).toBe('Mẹ, 19:34 28/11/2026 (xác nhận từ tài khoản của em)');
  });

  it('ý kiến/nhận xét: bỏ thẻ HTML và ký tự điều khiển, cắt độ dài, rỗng → null', () => {
    expect(cleanPlainText('  <b>Con</b> ngoan\u0007\n quá  ', 300)).toBe('Con ngoan quá');
    expect(cleanPlainText('   ', 300)).toBeNull();
    expect(cleanPlainText(null, 300)).toBeNull();
    expect(cleanPlainText('a'.repeat(400), 300)).toHaveLength(300);
  });
});
