import { SCOUT_NO_RESULT_TEXT } from '@pvh/shared';
import { describe, expect, it } from 'vitest';
import {
  answerKeyFor,
  autoRunDue,
  budgetEnough,
  citationText,
  cleanSourceError,
  countFetch,
  deadLinkStep,
  diversityProblem,
  effectiveLevel,
  enoughCitations,
  fetchProblem,
  htmlToText,
  manualGrant,
  newDiversity,
  newFetchCounter,
  pageChunk,
  pickLinks,
  recordDiversity,
  reportsHide,
  requestMismatch,
  sameWork,
  scoutDailyMax,
  scoutManualMax,
  scoutRunBudget,
  scoutRunReason,
  scoutStopReason,
  supersededConfirmed,
  verifyCitations,
  type DiversityCandidate,
  type ScoutFilters,
} from './scout-rules.js';

// ───────────── Bước 46 ─────────────

describe('scoutRunBudget (trần mỗi lượt = min(env, còn lại trong ngày))', () => {
  it('còn nhiều → trần env; còn ít → phần còn lại (làm tròn xuống cent); hết → 0', () => {
    expect(scoutRunBudget(1, 5, 0.4)).toBe(1);
    expect(scoutRunBudget(1, 1, 0.37)).toBe(0.63);
    expect(scoutRunBudget(1, 0.3, 0.29)).toBe(0.01);
    expect(scoutRunBudget(1, 1, 1.2)).toBe(0);
    expect(scoutRunBudget(1, Number.NaN, 0)).toBe(0);
  });
  it('dưới 0,05 USD thì không đủ chạy', () => {
    expect(budgetEnough(0.05)).toBe(true);
    expect(budgetEnough(0.04)).toBe(false);
  });
});

describe('fetchProblem (trần đọc mỗi lượt)', () => {
  it('tối đa 8 trang mỗi nguồn, 20 trang mỗi lượt', () => {
    const c = newFetchCounter();
    for (let i = 0; i < 8; i++) {
      expect(fetchProblem(c, 'a', 'Bộ GD&ĐT')).toBeNull();
      countFetch(c, 'a');
    }
    expect(fetchProblem(c, 'a', 'Bộ GD&ĐT')).toMatch(/Đã đọc đủ 8 trang của Bộ GD&ĐT/);
    for (let i = 0; i < 8; i++) countFetch(c, 'b');
    for (let i = 0; i < 4; i++) countFetch(c, 'c');
    expect(c.total).toBe(20);
    expect(fetchProblem(c, 'd', 'Nguồn D')).toMatch(/Đã đọc đủ 20 trang của lượt này/);
  });
  it('đọc tiếp cùng trang không gọi countFetch nên không tính thêm (bộ nhớ đệm của lượt)', () => {
    const c = newFetchCounter();
    countFetch(c, 'a');
    // Lần đọc offset 6000, 12000… của cùng trang: tool lấy trang từ bộ nhớ đệm, không đếm.
    expect(c).toEqual({ total: 1, perSource: new Map([['a', 1]]) });
  });
});

describe('pageChunk / pickLinks (đọc gọn)', () => {
  const text = 'a'.repeat(6000) + 'b'.repeat(6000) + 'c'.repeat(100);
  it('cắt 6.000 ký tự theo offset, kèm nextOffset và tổng', () => {
    expect(pageChunk(text)).toMatchObject({ offset: 0, nextOffset: 6000, totalChars: 12_100 });
    expect(pageChunk(text, 6000).text).toBe('b'.repeat(6000));
    expect(pageChunk(text, 12_000)).toMatchObject({ text: 'c'.repeat(100), nextOffset: null });
    expect(pageChunk(text, 99_999)).toMatchObject({ text: '', nextOffset: null });
    expect(pageChunk('ngắn')).toMatchObject({ text: 'ngắn', nextOffset: null, totalChars: 4 });
  });
  it('liên kết: bỏ trùng, tệp trước, tối đa 40, chữ ≤ 80 ký tự', () => {
    const links = [
      { url: 'https://a.vn/1', text: 'trang 1', file: false },
      { url: 'https://a.vn/1', text: 'trùng', file: false },
      { url: 'https://a.vn/de.pdf', text: 'x'.repeat(200), file: true },
      ...Array.from({ length: 60 }, (_, i) => ({ url: `https://a.vn/p${i}`, text: `p${i}`, file: false })),
    ];
    const picked = pickLinks(links);
    expect(picked).toHaveLength(40);
    expect(picked[0]).toMatchObject({ url: 'https://a.vn/de.pdf', file: true });
    expect(picked[0].text).toHaveLength(80);
    expect(picked.filter((l) => l.url === 'https://a.vn/1')).toHaveLength(1);
  });
});

describe('autoRunDue (lịch lượt tự động, giờ Việt Nam)', () => {
  // 2026-11-16 là thứ Hai; 02:30 giờ VN = 19:30 UTC hôm trước.
  const monday = new Date('2026-11-15T19:30:00Z');
  const tuesday = new Date('2026-11-16T19:30:00Z');
  const thursday = new Date('2026-11-18T19:30:00Z');
  it('daily mọi ngày, off không ngày nào, twice_weekly chỉ thứ Hai và thứ Năm', () => {
    expect(autoRunDue('daily', tuesday)).toBe(true);
    expect(autoRunDue('off', monday)).toBe(false);
    expect(autoRunDue('twice_weekly', monday)).toBe(true);
    expect(autoRunDue('twice_weekly', thursday)).toBe(true);
    expect(autoRunDue('twice_weekly', tuesday)).toBe(false);
    expect(autoRunDue('lạ', tuesday)).toBe(true);
  });
});

describe('scoutStopReason', () => {
  it('dừng vì hết ngân sách/số vòng, có hoặc chưa có đề xuất', () => {
    expect(scoutStopReason('BUDGET', 2, 1, 30)).toBe('Dừng vì hết ngân sách lượt (1,00 USD) – đã đề xuất 2');
    expect(scoutStopReason('TURNS', 0, 1, 30)).toBe('Dừng vì hết số vòng (30) trước khi tìm được tài liệu phù hợp');
  });
});

const pages = [
  'Đề thi tốt nghiệp trung học phổ thông năm 2025. Môn thi: Toán. Thời gian làm bài 90 phút, không kể thời gian phát đề.',
  'Câu 1. Cho hàm số y = x³ − 3x + 1. Tìm khoảng đồng biến của hàm số đã cho.\nCâu 2. Tính tích phân từ 0 đến 1.',
];

describe('verifyCitations', () => {
  it('nhận câu trích đúng trang, so không dấu và gộp khoảng trắng', () => {
    const { valid, dropped } = verifyCitations(
      [
        { text: 'Đề thi tốt nghiệp môn Toán 2025', page: 1, quote: 'Thời gian làm bài 90 phút' },
        { text: 'Câu 1 về khoảng đồng biến', page: 2, quote: 'tim   khoang dong bien cua ham so' },
      ],
      pages,
    );
    expect(valid).toHaveLength(2);
    expect(dropped).toBe(0);
    expect(enoughCitations(valid)).toBe(true);
  });

  it('bỏ ý sai trang, sai chữ, quá ngắn, quá dài, trùng câu trích', () => {
    const { valid, dropped } = verifyCitations(
      [
        { text: 'Sai trang', page: 1, quote: 'Tìm khoảng đồng biến của hàm số' },
        { text: 'Sai chữ', page: 1, quote: 'Thời gian làm bài 120 phút' },
        { text: 'Quá ngắn', page: 1, quote: 'Môn thi' },
        { text: 'Quá dài', page: 1, quote: 'x'.repeat(201) },
        { text: 'Trang không có', page: 9, quote: 'Thời gian làm bài 90 phút' },
        { text: 'Đúng', page: 1, quote: 'không kể thời gian phát đề' },
        { text: 'Trùng', page: 1, quote: 'Không kể thời gian phát đề.' },
      ],
      pages,
    );
    expect(valid.map((v) => v.text)).toEqual(['Đúng']);
    expect(dropped).toBe(6);
    expect(enoughCitations(valid)).toBe(false);
  });

  it('không khớp nửa từ (khớp theo từ nguyên vẹn)', () => {
    expect(verifyCitations([{ text: 'x', page: 1, quote: 'hoi gian lam bai 90 phu' }], pages).valid).toHaveLength(0);
  });

  it('mức LINK/bản scan: một "trang" là chữ trang nguồn, page để trống', () => {
    const { valid } = verifyCitations([{ text: 'Mô tả', page: null, quote: 'Thời gian làm bài 90 phút' }], [pages[0]]);
    expect(valid).toHaveLength(1);
    expect(valid[0].page).toBeNull();
  });

  it('chuẩn hoá: bỏ dấu, dấu câu, gạch nối cuối dòng', () => {
    expect(citationText('Hàm  số đồng-\nbiến, (trên) R!')).toBe('ham so dongbien tren r');
  });
});

describe('mức lưu, đáp án, trần mỗi ngày', () => {
  it('nguồn chỉ cho liên kết thì hạ FILE → LINK', () => {
    expect(effectiveLevel('FILE', 'FILE')).toBe('FILE');
    expect(effectiveLevel('FILE', 'LINK')).toBe('LINK');
    expect(effectiveLevel('LINK', 'FILE')).toBe('LINK');
  });

  it('đáp án chính thức chỉ khi là đề thi và có tệp cùng nguồn', () => {
    const sha = 'a'.repeat(64);
    expect(answerKeyFor('EXAM', { sha256: sha, sourceId: 1n }, 1n)).toBe('OFFICIAL');
    expect(answerKeyFor('EXAM', { sha256: sha, sourceId: 2n }, 1n)).toBe('NONE');
    expect(answerKeyFor('EXAM', null, 1n)).toBe('NONE');
    expect(answerKeyFor('READING', { sha256: sha, sourceId: 1n }, 1n)).toBe('NONE');
    expect(answerKeyFor('EXAM', { sha256: 'không phải băm', sourceId: 1n }, 1n)).toBe('NONE');
  });

  it('trần đề xuất: nhỏ nhất giữa cấu hình, env, trần cứng 10', () => {
    expect(scoutDailyMax(5, 10)).toBe(5);
    expect(scoutDailyMax(8, 3)).toBe(3);
    expect(scoutDailyMax(50, 50)).toBe(10);
    expect(scoutDailyMax(Number.NaN, 10)).toBe(0);
  });
});

describe('ngưỡng tự ẩn', () => {
  it('đủ số người khác nhau báo thì ẩn', () => {
    const r = (id: string, staff = false) => ({ reporterId: id, reason: 'WRONG_CONTENT' as const, staff });
    expect(reportsHide([r('1'), r('2')], 3)).toBe(false);
    expect(reportsHide([r('1'), r('2'), r('3')], 3)).toBe(true);
    expect(reportsHide([r('1'), r('1'), r('1')], 3)).toBe(false);
  });

  it('một nhân sự báo vi phạm bản quyền là đủ; học sinh thì không', () => {
    expect(reportsHide([{ reporterId: '1', reason: 'COPYRIGHT', staff: true }], 3)).toBe(true);
    expect(reportsHide([{ reporterId: '1', reason: 'COPYRIGHT', staff: false }], 3)).toBe(false);
  });

  it('link chết: 404/410 hai lần cách nhau ≥ 24 giờ', () => {
    const t0 = new Date('2026-11-01T00:00:00Z');
    const first = deadLinkStep({ failCount: 0, failedAt: null }, 404, t0);
    expect(first).toEqual({ failCount: 1, failedAt: t0, hide: false });
    const soon = deadLinkStep(first, 410, new Date(t0.getTime() + 3600_000));
    expect(soon.hide).toBe(false);
    expect(deadLinkStep(first, 404, new Date(t0.getTime() + 24 * 3600_000)).hide).toBe(true);
    // lỗi mạng/5xx không tính, còn sống thì về 0
    expect(deadLinkStep(first, 'error', new Date(t0.getTime() + 48 * 3600_000))).toEqual({ ...first, hide: false });
    expect(deadLinkStep(first, 503, new Date(t0.getTime() + 48 * 3600_000)).hide).toBe(false);
    expect(deadLinkStep(first, 200, new Date())).toEqual({ failCount: 0, failedAt: null, hide: false });
  });

  it('văn bản hết hiệu lực: câu trích phải nằm nguyên văn trong trang và nói hết hiệu lực/thay thế', () => {
    const page = 'Quyết định số 12/QĐ-BGDĐT hết hiệu lực kể từ ngày 01/9/2026 và được thay thế bởi Quyết định 99.';
    expect(supersededConfirmed(page, 'Quyết định số 12/QĐ-BGDĐT hết hiệu lực kể từ ngày 01/9/2026')).toBe(true);
    expect(supersededConfirmed(page, 'được thay thế bởi Quyết định 99')).toBe(true);
    expect(supersededConfirmed(page, 'Quyết định số 12/QĐ-BGDĐT kể từ ngày 01/9/2026')).toBe(false); // không có cụm hết hiệu lực
    expect(supersededConfirmed(page, 'Quyết định số 13 hết hiệu lực kể từ ngày 01/9/2026')).toBe(false); // không có trong trang
  });
});

describe('htmlToText', () => {
  it('bỏ script/style, giữ chữ và liên kết tuyệt đối', () => {
    const html = `<html><head><title>Đề thi &amp; đáp án</title><style>p{}</style></head><body>
      <script>alert(1)</script><p>Đề thi môn Toán</p><a href="/files/de.pdf">Tải đề</a><a href="javascript:x">x</a></body></html>`;
    const r = htmlToText(html, 'https://moet.gov.vn/tin/1');
    expect(r.title).toBe('Đề thi & đáp án');
    expect(r.text).toContain('Đề thi môn Toán');
    expect(r.text).not.toContain('alert');
    expect(r.links).toEqual([{ url: 'https://moet.gov.vn/files/de.pdf', text: 'Tải đề' }]);
  });
});

// ───────────── Bước 45 ─────────────

const doc = (over: Partial<DiversityCandidate> = {}): DiversityCandidate => ({
  sourceId: '1',
  sourceName: 'Bộ GD&ĐT',
  subjectId: '10',
  subjectName: 'Lịch sử',
  title: 'Đề thi tốt nghiệp THPT 2025 môn Lịch sử',
  ...over,
});
const NO_FILTER: ScoutFilters | null = null;

describe('diversityProblem / recordDiversity', () => {
  // Cách đếm: tên miền nguồn = đề xuất ĐƯỢC LƯU + đề xuất BỊ BỎ SAU KHI ĐÃ TẢI (sai trích dẫn). Bị luật từ chối TRƯỚC khi tải
  // (người gọi không gọi recordDiversity) thì không tính. Môn và tác phẩm chỉ đếm đề xuất được lưu.
  it('tối đa 2 đề xuất cùng một nguồn trong lượt; đề xuất bị bỏ sau khi tải cũng tính', () => {
    const state = newDiversity();
    expect(diversityProblem(state, doc(), NO_FILTER)).toBeNull();
    recordDiversity(state, doc({ title: 'Tài liệu A khác hẳn', subjectId: '11' }), 'proposed');
    recordDiversity(state, doc({ title: 'Tài liệu B sai trích dẫn', subjectId: '12' }), 'discarded');
    expect(diversityProblem(state, doc({ title: 'Tài liệu C', subjectId: '13' }), NO_FILTER)).toMatch(/Đã đủ 2 đề xuất từ Bộ GD&ĐT/);
    // Nguồn khác vẫn được.
    expect(diversityProblem(state, doc({ sourceId: '2', sourceName: 'Sở', title: 'Tài liệu C', subjectId: '13' }), NO_FILTER)).toBeNull();
  });

  it('tên miền con tính chung nguồn: đếm theo sourceId (sourceFor đã quy tên miền con về nguồn cha)', () => {
    const state = newDiversity();
    recordDiversity(state, doc({ title: 'a1 khác', subjectId: null }), 'proposed');
    recordDiversity(state, doc({ title: 'a2 khác', subjectId: null }), 'proposed');
    expect(diversityProblem(state, doc({ title: 'từ thi.moet.gov.vn', subjectId: null }), NO_FILTER)).toMatch(/Đã đủ 2/);
  });

  it('bị luật từ chối trước khi tải thì không tính (không gọi recordDiversity)', () => {
    const state = newDiversity();
    recordDiversity(state, doc({ title: 'x1' }), 'proposed');
    expect(state.perSource.get('1')).toBe(1);
    expect(diversityProblem(state, doc({ title: 'x2 khác hẳn', subjectId: '99' }), NO_FILTER)).toBeNull();
  });

  it('lượt không chọn môn: tối đa 2 đề xuất cùng môn (đếm đề xuất được lưu, không đếm bị bỏ)', () => {
    const state = newDiversity();
    recordDiversity(state, doc({ sourceId: '1', title: 'Sử 1' }), 'proposed');
    recordDiversity(state, doc({ sourceId: '2', title: 'Sử 2 bị bỏ' }), 'discarded');
    expect(diversityProblem(state, doc({ sourceId: '3', title: 'Sử 3' }), NO_FILTER)).toBeNull();
    recordDiversity(state, doc({ sourceId: '3', title: 'Sử 3' }), 'proposed');
    expect(diversityProblem(state, doc({ sourceId: '4', title: 'Sử 4' }), NO_FILTER)).toMatch(/Đã đủ 2 đề xuất môn Lịch sử/);
    // Lượt có chọn môn thì không giới hạn theo môn.
    expect(diversityProblem(state, doc({ sourceId: '4', title: 'Sử 4' }), { type: null, subjectId: '10', subjectName: 'Lịch sử', gradeLevel: null })).toBeNull();
  });

  it('không đề xuất hai tài liệu cùng tác phẩm/đề trong một lượt', () => {
    const state = newDiversity();
    recordDiversity(state, doc({ title: 'Truyện Kiều – Nguyễn Du' }), 'proposed');
    expect(diversityProblem(state, doc({ sourceId: '2', title: 'truyen kieu nguyen du (ban day du)' }), NO_FILTER)).toMatch(/Trùng tác phẩm/);
    expect(sameWork('Truyện Kiều', 'Truyện Kiều – Nguyễn Du')).toBe(false); // quá ngắn để kết luận
    expect(sameWork('Truyện Kiều – Nguyễn Du', 'Truyện Kiều – Nguyễn Du (bản đầy đủ)')).toBe(true);
    expect(sameWork('Đề thi Toán 2025', 'Đề thi Toán 2024')).toBe(false);
  });
});

describe('requestMismatch (định hướng là ràng buộc cứng)', () => {
  const filters: ScoutFilters = { type: 'EXAM', subjectId: '10', subjectName: 'Lịch sử', gradeLevel: 12 };
  const ok = { type: 'EXAM' as const, subjectId: '10', gradeLevel: 12, gradeLevels: [] as number[] };
  it('đúng loại/môn/khối → null; khối khớp qua đối tượng khối cũng được', () => {
    expect(requestMismatch(filters, ok)).toBeNull();
    expect(requestMismatch(filters, { ...ok, gradeLevel: null, gradeLevels: [11, 12] })).toBeNull();
    expect(requestMismatch(null, { ...ok, type: 'READING' })).toBeNull();
  });
  it('sai loại, sai môn, thiếu/khác khối → lý do nêu rõ yêu cầu', () => {
    expect(requestMismatch(filters, { ...ok, type: 'READING' })).toBe('Không đúng yêu cầu: cần Đề thi · Lịch sử · Khối 12 – hãy tìm tài liệu khác');
    expect(requestMismatch(filters, { ...ok, subjectId: '11' })).toMatch(/^Không đúng yêu cầu/);
    expect(requestMismatch(filters, { ...ok, subjectId: null })).toMatch(/^Không đúng yêu cầu/);
    expect(requestMismatch(filters, { ...ok, gradeLevel: 11, gradeLevels: [11] })).toMatch(/^Không đúng yêu cầu/);
    expect(requestMismatch(filters, { ...ok, gradeLevel: null })).toMatch(/^Không đúng yêu cầu/);
  });
});

describe('hạn mức yêu cầu tay', () => {
  it('trần toàn trường = nhỏ nhất giữa cấu hình và biến môi trường', () => {
    expect(scoutManualMax(10, 20)).toBe(10);
    expect(scoutManualMax(30, 20)).toBe(20);
    expect(scoutManualMax(Number.NaN, 20)).toBe(0);
  });
  it('còn ít hơn số xin → chạy với số còn lại; hết → 0; không quá 5 mỗi lượt', () => {
    expect(manualGrant(5, 10, 8)).toEqual({ count: 2, remaining: 2 });
    expect(manualGrant(3, 10, 0)).toEqual({ count: 3, remaining: 10 });
    expect(manualGrant(5, 10, 10)).toEqual({ count: 0, remaining: 0 });
    expect(manualGrant(9, 20, 0).count).toBe(5);
  });
});

describe('cleanSourceError / scoutRunReason', () => {
  it('lỗi nguồn không chứa URL đầy đủ, ≤ 200 ký tự', () => {
    const e = cleanSourceError('Không tải được trang nguồn: https://moet.gov.vn/x?token=abc trả mã 500 ' + 'x'.repeat(300));
    expect(e).not.toContain('moet.gov.vn/x');
    expect(e).not.toContain('token');
    expect(e.length).toBeLessThanOrEqual(200);
  });
  it('lượt tay không ra gì → câu hướng dẫn; chỉ một nguồn đọc được → nói rõ', () => {
    expect(scoutRunReason({ trigger: 'MANUAL', failedReason: null, proposed: 0, sourcesUsed: 0, sourcesFailed: 0, usedSourceNames: [] })).toBe(SCOUT_NO_RESULT_TEXT);
    expect(scoutRunReason({ trigger: 'AUTO', failedReason: null, proposed: 2, sourcesUsed: 1, sourcesFailed: 3, usedSourceNames: ['Wikisource'] })).toBe(
      'Chỉ đọc được 1 nguồn (Wikisource); các nguồn khác lỗi – xem trang Nguồn tài liệu.',
    );
    expect(scoutRunReason({ trigger: 'AUTO', failedReason: null, proposed: 2, sourcesUsed: 2, sourcesFailed: 0, usedSourceNames: [] })).toBeNull();
    expect(scoutRunReason({ trigger: 'MANUAL', failedReason: 'Chạm trần chi phí', proposed: 0, sourcesUsed: 0, sourcesFailed: 0, usedSourceNames: [] })).toBe('Chạm trần chi phí');
  });
});
