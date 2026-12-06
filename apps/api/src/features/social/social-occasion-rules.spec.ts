import { occasionsBetween, type OccasionOccurrence } from '@pvh/shared';
import { hasEmoji, occasionPublishAt, parseSocialVariants, reminderTargets, solemnModeProblem, stripEmoji, validateCardSpecs } from './social-occasion-rules.js';

const ctx = { photoIds: new Set(['11', '12']), solemn: false, dateLabel: '20/11/2027', lunarLabel: null, occasionName: 'Ngày Nhà giáo Việt Nam' };

describe('validateCardSpecs (bước 55)', () => {
  it('nhận đặc tả hợp lệ, ngày và tên dịp do code điền; đặc tả hỏng bị bỏ và đếm, không âm thầm sửa', () => {
    const { cards, dropped } = validateCardSpecs(
      [
        { template: 'occasion', motif: 'teacher', fields: { headline: 'Tri ân thầy cô', dateLabel: '01/01/1999' }, photoMediaId: null },
        { template: 'hack', fields: { headline: 'A' } }, // mẫu lạ
        { template: 'occasion', motif: 'unicorn', fields: { headline: 'B' } }, // hoạ tiết lạ
        { template: 'notice', fields: { headline: 'x'.repeat(71) } }, // vượt 70 ký tự
        { template: 'news', fields: { headline: 'C' }, photoMediaId: '99' }, // ảnh không được phép
        { template: 'news', fields: { headline: 'D' } }, // mẫu cần ảnh mà không có ảnh
        { template: 'occasion', motif: 'flag', fields: { headline: 'E' }, photoMediaId: '12' },
      ],
      ctx,
    );
    expect(dropped).toBe(5);
    expect(cards).toHaveLength(2);
    expect(cards[0]).toEqual({ template: 'occasion', motif: 'teacher', fields: { headline: 'Tri ân thầy cô', dateLabel: '20/11/2027', occasion: 'Ngày Nhà giáo Việt Nam' }, photoMediaId: null });
    expect(cards[1]!.photoMediaId).toBe('12');
  });

  it('tối đa 3 phương án; phần thừa tính là bị bỏ', () => {
    const one = { template: 'notice', fields: { headline: 'A' } };
    const r = validateCardSpecs([one, one, one, one, one], ctx);
    expect(r.cards).toHaveLength(3);
    expect(r.dropped).toBe(2);
  });

  it('dịp trang trọng: bỏ hoạ tiết vui và mẫu "chúc mừng"', () => {
    const solemn = { ...ctx, solemn: true };
    const r = validateCardSpecs(
      [
        { template: 'occasion', motif: 'tet', fields: { headline: 'A' } },
        { template: 'celebrate', fields: { headline: 'B' } },
        { template: 'occasion', motif: 'remembrance', fields: { headline: 'Đời đời nhớ ơn' } },
      ],
      solemn,
    );
    expect(r.cards.map((c) => c.motif)).toEqual(['remembrance']);
    expect(r.dropped).toBe(2);
  });

  it('không phải mảng → không có đặc tả', () => {
    expect(validateCardSpecs('abc', ctx)).toEqual({ cards: [], dropped: 0 });
  });
});

describe('parseSocialVariants (bước 55)', () => {
  const reply = JSON.stringify({
    variants: [
      { length: 'short', facebookText: 'Ngắn 🎉', zaloTitle: 'Z', zaloText: 'z' },
      { length: 'medium', facebookText: 'Vừa', zaloTitle: null, zaloText: 'zz' },
      { length: 'long', facebookText: 'x'.repeat(3000), zaloTitle: null, zaloText: null },
      { length: 'extra', facebookText: 'bị bỏ' },
    ],
    cards: [{ template: 'occasion', motif: 'teacher', fields: { headline: 'Tri ân' } }, { template: 'nope', fields: { headline: 'x' } }],
  });

  it('3 phương án, cắt độ dài, ô ảnh của bản cũ lấy từ đặc tả hợp lệ đầu tiên', () => {
    const r = parseSocialVariants(`Đây là JSON: ${reply}`, 'variants', { fallbackTemplate: 'notice', textMax: 1000, ...ctx });
    expect(r.variants.map((v) => v.length)).toEqual(['short', 'medium', 'long']);
    expect(r.variants[2]!.facebookText!.length).toBe(1000);
    expect(r.cards).toHaveLength(1);
    expect(r.dropped).toBe(1);
    expect(r.template).toBe('occasion');
    expect(r.cardFields.headline).toBe('Tri ân');
  });

  it('dịp trang trọng: bỏ emoji khỏi chữ', () => {
    const r = parseSocialVariants(reply, 'variants', { fallbackTemplate: 'notice', ...ctx, solemn: true });
    expect(r.variants[0]!.facebookText).toBe('Ngắn');
    expect(r.variants.every((v) => !hasEmoji(v.facebookText ?? ''))).toBe(true);
  });

  it('sửa nhanh: một phương án, không đặc tả ảnh', () => {
    const r = parseSocialVariants('{"facebookText":"Ngắn hơn","zaloTitle":null,"zaloText":null}', 'shorter', { fallbackTemplate: 'notice', ...ctx });
    expect(r.variants).toEqual([{ length: null, facebookText: 'Ngắn hơn', zaloTitle: null, zaloText: null }]);
    expect(r.cards).toEqual([]);
  });

  it('JSON hỏng hoặc không có chữ → lỗi tiếng Việt', () => {
    expect(() => parseSocialVariants('không có json', 'variants', { fallbackTemplate: 'notice', ...ctx })).toThrow(/định dạng/);
    expect(() => parseSocialVariants('{"variants": [{', 'variants', { fallbackTemplate: 'notice', ...ctx })).toThrow(/định dạng/);
    expect(() => parseSocialVariants('{"variants": [{"facebookText": null}]}', 'variants', { fallbackTemplate: 'notice', ...ctx })).toThrow(/chưa viết/);
  });
});

describe('giọng của dịp (bước 55)', () => {
  it('"Thêm emoji" bị từ chối với dịp trang trọng', () => {
    expect(solemnModeProblem('emoji_more', 'solemn')).toMatch(/trang trọng/);
    expect(solemnModeProblem('emoji_none', 'solemn')).toBeNull();
    expect(solemnModeProblem('emoji_more', 'celebrate')).toBeNull();
    expect(solemnModeProblem('emoji_more', null)).toBeNull();
  });

  it('stripEmoji giữ chữ tiếng Việt và dấu câu', () => {
    expect(stripEmoji('Đời đời nhớ ơn 🙏🕯️ các anh hùng liệt sĩ.')).toBe('Đời đời nhớ ơn các anh hùng liệt sĩ.');
  });

  it('giờ gợi ý đăng bài dịp: 07:00 ngày của dịp, giờ Việt Nam', () => {
    expect(new Date(occasionPublishAt('2027-07-27')).toISOString()).toBe('2027-07-27T00:00:00.000Z');
  });
});

describe('reminderTargets (bước 55)', () => {
  const none = { hasPost: () => false, hasSuggestion: () => false };
  const list = (from: string, to: string) => occasionsBetween(from, to, [], { overrides: { childrens_day: true } });

  it('đúng hôm nay + 7 (D7) và hôm nay + 1 (D1); ngày khác bỏ qua', () => {
    const today = '2027-11-13';
    const t = reminderTargets(today, list('2027-11-14', '2027-11-20'), none);
    expect(t.map((x) => [x.occurrence.key, x.stage])).toEqual([['teachers_day', 'D7']]);
    expect(reminderTargets('2027-11-19', list('2027-11-20', '2027-11-26'), none).map((x) => x.stage)).toEqual(['D1']);
    expect(reminderTargets('2027-11-15', list('2027-11-16', '2027-11-22'), none)).toEqual([]);
  });

  it('đã có bài hẹn/đăng hoặc đã có nháp cùng mốc → bỏ', () => {
    const occ = list('2027-11-20', '2027-11-20');
    expect(reminderTargets('2027-11-19', occ, { hasPost: (k, d) => k === 'teachers_day' && d === '2027-11-20', hasSuggestion: () => false })).toEqual([]);
    expect(reminderTargets('2027-11-19', occ, { hasPost: () => false, hasSuggestion: (k, d, s) => s === 'D1' })).toEqual([]);
    expect(reminderTargets('2027-11-19', occ, { hasPost: () => false, hasSuggestion: (k, d, s) => s === 'D7' })).toHaveLength(1);
  });

  it('qua năm: 25/12 → D7 là Tết Dương lịch năm sau; trùng ngày nhắc đủ từng dịp; D1 xếp trước', () => {
    expect(reminderTargets('2026-12-25', list('2026-12-26', '2027-01-01'), none).map((x) => x.occurrence.key)).toEqual(['new_year']);
    const custom = occasionsBetween('2027-03-26', '2027-03-26', [{ id: '5', title: 'Hội trại', calendar: 'SOLAR', month: 3, day: 26, year: null, tone: 'celebrate', motif: 'youth', enabled: true }]);
    expect(reminderTargets('2027-03-25', custom, none)).toHaveLength(2);
    const mixed: OccasionOccurrence[] = [...list('2027-06-01', '2027-06-01'), ...list('2027-05-26', '2027-05-26')];
    // 25/5: 1/6 là D7, không dịp nào 26/5 → chỉ D7. Ghép thử D1 + D7 cùng lúc:
    const both = reminderTargets('2027-05-25', [...mixed, ...occasionsBetween('2027-05-26', '2027-05-26', [{ id: '9', title: 'Tổng kết', calendar: 'SOLAR', month: 5, day: 26, year: 2027, tone: 'celebrate', motif: 'graduation', enabled: true }])], none);
    expect(both.map((x) => x.stage)).toEqual(['D1', 'D7']);
  });

  it('dịp đang tắt không nhắc', () => {
    const off = occasionsBetween('2027-06-01', '2027-06-01', [], { includeDisabled: true });
    expect(reminderTargets('2027-05-25', off, none)).toEqual([]);
  });
});
