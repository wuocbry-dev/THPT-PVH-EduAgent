import { describe, expect, it } from 'vitest';
import {
  answerKeyFor,
  citationText,
  deadLinkStep,
  effectiveLevel,
  enoughCitations,
  htmlToText,
  reportsHide,
  scoutDailyMax,
  supersededConfirmed,
  verifyCitations,
} from './scout-rules.js';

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
