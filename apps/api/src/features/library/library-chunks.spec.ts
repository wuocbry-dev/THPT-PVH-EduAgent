import { describe, expect, it } from 'vitest';
import { chunkPages, joinChunks, MAX_SEARCH_TERMS, searchTerms } from './library-chunks.js';

const sentence = (i: number) => `Câu số ${i} nói về định luật Niu-tơn và chuyển động thẳng đều. `;
const longPage = Array.from({ length: 60 }, (_, i) => sentence(i)).join('');

describe('chunkPages', () => {
  it('trang ngắn thành một đoạn, giữ số trang, bỏ trang trống, search_text không dấu', () => {
    const chunks = chunkPages(['Định luật I Niu-tơn', '   ', 'Trang ba']);
    expect(chunks).toHaveLength(2);
    expect(chunks[0]).toMatchObject({ page: 1, seq: 0, overlapChars: 0, text: 'Định luật I Niu-tơn', searchText: 'dinh luat i niu ton' });
    expect(chunks[1]).toMatchObject({ page: 3, seq: 1 });
  });

  it('trang dài: mỗi đoạn ≤ cỡ đoạn, cắt ở hết câu, gối đầu và ghép lại đúng nguyên trang', () => {
    const chunks = chunkPages([longPage], 400, 60);
    expect(chunks.length).toBeGreaterThan(5);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(400);
    // Cắt sau dấu chấm (trừ đoạn cuối).
    for (const c of chunks.slice(0, -1)) expect(c.text.trimEnd().endsWith('.')).toBe(true);
    // Đoạn sau (trừ đoạn đầu) gối đầu bằng phần cuối đoạn trước, không bắt đầu giữa chữ.
    for (const [i, c] of chunks.entries()) {
      if (i === 0) continue;
      expect(c.overlapChars).toBeGreaterThan(0);
      expect(c.overlapChars).toBeLessThanOrEqual(60);
      expect(chunks[i - 1].text.endsWith(c.text.slice(0, c.overlapChars))).toBe(true);
      expect(/\s/.test(chunks[i - 1].text.at(-c.overlapChars - 1) ?? ' ')).toBe(true);
    }
    expect(joinChunks(chunks)).toBe(longPage.trim());
  });

  it('không vắt qua trang và đánh số đoạn liên tục', () => {
    const chunks = chunkPages([longPage, longPage], 500, 50);
    const pages = chunks.map((c) => c.page);
    expect(pages[0]).toBe(1);
    expect(pages.at(-1)).toBe(2);
    expect(chunks.map((c) => c.seq)).toEqual(chunks.map((_, i) => i));
    const second = chunks.filter((c) => c.page === 2);
    expect(second[0].overlapChars).toBe(0);
    expect(joinChunks(second)).toBe(longPage.trim());
  });

  it('chữ không có khoảng trắng vẫn chia được (cắt cứng)', () => {
    const chunks = chunkPages(['x'.repeat(1000)], 300, 40);
    expect(chunks.every((c) => c.text.length <= 300 && c.text.length > c.overlapChars)).toBe(true);
    expect(joinChunks(chunks)).toBe('x'.repeat(1000));
  });
});

describe('searchTerms', () => {
  it('bỏ dấu, bỏ từ hỏi, cặp âm tiết nặng hơn âm tiết đơn', () => {
    const terms = searchTerms('Định luật 2 Niu-tơn là gì vậy ạ?');
    expect(terms.filter((t) => t.weight === 3).map((t) => t.term)).toEqual(['dinh luat', 'luat 2', '2 niu', 'niu ton']);
    expect(terms.filter((t) => t.weight === 1).map((t) => t.term)).toEqual(['dinh', 'luat', '2', 'niu', 'ton']);
  });

  it('gõ không dấu cho cùng kết quả; chỉ còn ký tự a-z, số, khoảng trắng (an toàn cho LIKE)', () => {
    expect(searchTerms('dinh luat 2 niu ton')).toEqual(searchTerms('ĐỊNH LUẬT 2 NIU TƠN'));
    for (const t of searchTerms("100% _x' OR 1=1; -- đ")) expect(t.term).toMatch(/^[a-z0-9 ]+$/);
  });

  it('câu chỉ gồm từ hỏi vẫn có cụm tìm; giới hạn số cụm', () => {
    expect(searchTerms('là gì').map((t) => t.term)).toContain('la gi');
    expect(searchTerms(Array.from({ length: 40 }, (_, i) => `tu${i}`).join(' '))).toHaveLength(MAX_SEARCH_TERMS);
    expect(searchTerms('   ')).toEqual([]);
  });
});
