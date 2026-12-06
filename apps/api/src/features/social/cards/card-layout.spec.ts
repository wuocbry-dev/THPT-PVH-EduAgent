import { balanceLines, coverCrop, fitHeadline, HEADLINE_TOO_LONG, needsBackdrop, splitDateLabel, wrapLines } from './card-layout.js';

// Hàm đo giả: mỗi ký tự rộng 0,5 × cỡ chữ.
const measure = (text: string, size: number) => text.length * size * 0.5;

describe('card-layout (bước 54)', () => {
  it('wrapLines ngắt theo từ, cắt từ quá dài theo ký tự, dòng cuối thêm "…" ở ranh giới từ', () => {
    expect(wrapLines('Ước mơ Hướng nghiệp Phan Văn Hớn', 120, 20, measure).lines).toEqual(['Ước mơ Hướng', 'nghiệp Phan', 'Văn Hớn']);
    expect(wrapLines('aaaaaaaaaaaaaaaaaaaaaaaaa', 100, 20, measure).lines).toEqual(['aaaaaaaaaa', 'aaaaaaaaaa', 'aaaaa']);
    const cut = wrapLines('một hai ba bốn năm sáu bảy tám chín mười', 100, 20, measure, 2);
    expect(cut.overflow).toBe(true);
    expect(cut.lines).toHaveLength(2);
    expect(cut.lines[1]!.endsWith('…')).toBe(true);
    expect(cut.lines[1]!.replace('…', '').split(' ').every((w) => 'một hai ba bốn năm sáu bảy tám chín mười'.split(' ').includes(w))).toBe(true);
    expect(cut.lines.every((l) => measure(l, 20) <= 100)).toBe(true);
  });

  it('fitHeadline giảm cỡ chữ tới khi vừa số dòng; không vừa → lỗi tiếng Việt, không cắt tiêu đề', () => {
    const text = 'Lễ kỷ niệm ngày Nhà giáo Việt Nam 20/11, tuyên dương học sinh xuất sắc';
    const fit = fitHeadline(text, { sizes: [64, 56, 48, 40], maxWidth: 936, maxLines: 3, measure });
    expect(fit.lines.join(' ')).toBe(text);
    expect(fit.lines.length).toBeLessThanOrEqual(3);
    expect(fit.size).toBe(64);
    const narrow = fitHeadline(text, { sizes: [64, 56, 48, 40], maxWidth: 700, maxLines: 3, measure });
    expect(narrow.size).toBeLessThan(64);
    expect(() => fitHeadline(text, { sizes: [64], maxWidth: 300, maxLines: 3, measure })).toThrow(HEADLINE_TOO_LONG);
  });

  it('cắt ảnh phủ khung quanh giữa; ảnh lệch tỉ lệ nhiều cần nền mờ; tách ngày lớn', () => {
    expect(coverCrop(2000, 1000, 1000, 1000)).toEqual({ sx: 500, sy: 0, sw: 1000, sh: 1000 });
    expect(needsBackdrop(900, 1400, 1080, 760)).toBe(true); // ảnh dọc trong khung ngang
    expect(needsBackdrop(1600, 1000, 1080, 760)).toBe(false);
    expect(splitDateLabel('20/11/2026')).toEqual({ big: '20/11', small: '2026' });
    expect(splitDateLabel('Tuần này')).toEqual({ big: 'Tuần này', small: '' });
  });

  it('balanceLines (bước 55) giữ số dòng, dòng cuối không còn một chữ lẻ', () => {
    const text = 'Tri ân thầy cô những người thắp sáng ước mơ';
    const normal = wrapLines(text, 300, 20, measure);
    const balanced = balanceLines(text, 300, 20, measure);
    expect(balanced.lines).toHaveLength(normal.lines.length);
    expect(balanced.lines.join(' ')).toBe(text);
    const widths = balanced.lines.map((l) => measure(l, 20));
    expect(Math.max(...widths) - Math.min(...widths)).toBeLessThanOrEqual(Math.max(...normal.lines.map((l) => measure(l, 20))) - Math.min(...normal.lines.map((l) => measure(l, 20))));
    expect(balanceLines('Một dòng', 300, 20, measure).lines).toEqual(['Một dòng']);
  });
});
