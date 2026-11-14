import { describe, expect, it } from 'vitest';
import { makeDocx, makePdf, makeZip } from '../../../test/fixtures/make-documents.js';
import { cleanText, DocumentTextError, readDocumentText } from './document-text.js';

const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const LONG = 'Bien ban hop to chuyen mon thang 11 nam hoc 2026-2027';

const code = async (p: Promise<unknown>) => {
  try {
    await p;
    return 'ok';
  } catch (err) {
    return err instanceof DocumentTextError ? err.code : String(err);
  }
};

describe('readDocumentText – PDF', () => {
  it('đọc chữ theo trang, giữ thứ tự dòng', async () => {
    const r = await readDocumentText(makePdf([[LONG, 'Noi dung (1)'], ['Trang hai co chu']]), 'application/pdf');
    expect(r.text).toContain(LONG);
    expect(r.text).toContain('Noi dung (1)');
    expect(r.text.indexOf('Trang hai')).toBeGreaterThan(r.text.indexOf(LONG));
    expect(r).toMatchObject({ pages: 2, pagesRead: 2, truncated: false });
  });

  it('chỉ đọc số trang tối đa và báo bị cắt', async () => {
    const r = await readDocumentText(makePdf([[LONG], ['Trang 2 ' + LONG], ['Trang 3 khong doc']]), 'application/pdf', { maxPages: 2 });
    expect(r).toMatchObject({ pages: 3, pagesRead: 2, truncated: true });
    expect(r.text).not.toContain('Trang 3');
  });

  it('cắt theo số ký tự tối đa', async () => {
    const r = await readDocumentText(makePdf([[LONG, LONG, LONG]]), 'application/pdf', { maxChars: 30 });
    expect(r.text).toHaveLength(30);
    expect(r.truncated).toBe(true);
  });

  it('PDF không có lớp chữ (như bản scan) báo rõ, tệp hỏng và quá hạn thời gian báo không đọc được', async () => {
    expect(await code(readDocumentText(makePdf([[], []]), 'application/pdf'))).toBe('scanned');
    expect(await code(readDocumentText(Buffer.from('%PDF-1.4\nrac rac rac'), 'application/pdf'))).toBe('unreadable');
    expect(await code(readDocumentText(makePdf([[LONG]]), 'application/pdf', { timeoutMs: 1 }))).toBe('unreadable');
  });
});

describe('readDocumentText – DOCX', () => {
  it('đọc chữ các đoạn, ô bảng cách bằng tab, giải mã thực thể XML chuẩn', async () => {
    const xml =
      '<?xml version="1.0"?><w:document xmlns:w="w"><w:body>' +
      `<w:p><w:r><w:t>${LONG}</w:t></w:r></w:p>` +
      '<w:p><w:r><w:t>A &amp; B</w:t><w:tab/><w:t>C</w:t></w:r></w:p>' +
      '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>O1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>O2</w:t></w:r></w:p></w:tc></w:tr></w:tbl>' +
      '<w:p><w:r><w:delText>da xoa</w:delText><w:instrText>PAGE</w:instrText></w:r></w:p>' +
      '</w:body></w:document>';
    const r = await readDocumentText(makeDocx([], xml), DOCX);
    expect(r.text).toContain(LONG);
    expect(r.text).toContain('A & B\tC');
    expect(r.text).toMatch(/O1\s+O2/);
    expect(r.text).not.toMatch(/da xoa|PAGE/);
    expect(r.pages).toBeNull();
  });

  it('từ chối XML có DOCTYPE/ENTITY (bom thực thể)', async () => {
    const bomb =
      '<?xml version="1.0"?><!DOCTYPE lolz [<!ENTITY lol "lol"><!ENTITY lol2 "&lol;&lol;&lol;">]>' +
      `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>&lol2; ${LONG}</w:t></w:r></w:p></w:body></w:document>`;
    expect(await code(readDocumentText(makeDocx([], bomb), DOCX))).toBe('unsafe');
  });

  it('thiếu word/document.xml hoặc phần quá lớn sau giải nén thì không đọc', async () => {
    expect(await code(readDocumentText(makeZip({ 'a.txt': 'x' }), DOCX))).toBe('unreadable');
    const huge = `<w:document xmlns:w="w"><w:body><w:p><w:r><w:t>${'a'.repeat(9 * 1024 * 1024)}</w:t></w:r></w:p></w:body></w:document>`;
    expect(await code(readDocumentText(makeDocx([], huge), DOCX))).toBe('too_large');
  });

  it('tài liệu Word không có chữ báo như bản scan', async () => {
    expect(await code(readDocumentText(makeDocx(['', ' ']), DOCX))).toBe('scanned');
  });
});

describe('readDocumentText – loại khác, làm sạch chữ', () => {
  it('chỉ đọc PDF và DOCX', async () => {
    expect(await code(readDocumentText(Buffer.from('x'), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'))).toBe('unsupported');
  });

  it('bỏ ký tự điều khiển, gộp khoảng trắng và dòng trống thừa', () => {
    expect(cleanText('  a\u0000b   c \n\n\n\n d\u0085e  ')).toBe('a b c\n\n d e');
  });
});
