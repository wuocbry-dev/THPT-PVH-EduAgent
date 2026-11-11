import { crc32, deflateRawSync } from 'node:zlib';
import { detectMediaType } from './media-types.js';
import { detectOffice } from './office-zip.js';

// ZIP tối thiểu (local header + central directory + EOCD) để giả lập tệp Office trong test.
function zip(files: Record<string, string>, deflate = true): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.from(content);
    const body = deflate ? deflateRawSync(data) : data;
    const method = deflate ? 8 : 0;
    const nameBuf = Buffer.from(name);
    const crc = crc32(data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(body.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, body);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(method, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(body.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);
    offset += 30 + nameBuf.length + body.length;
  }
  const cd = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, eocd]);
}

const contentTypes = (main: string, extra = '') =>
  `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
  `<Default Extension="xml" ContentType="application/xml"/>` +
  `<Override PartName="/main.xml" ContentType="${main}"/>${extra}</Types>`;
const OOXML = 'application/vnd.openxmlformats-officedocument';
const office = (main: string, more: Record<string, string> = {}, deflate = true) =>
  zip({ '[Content_Types].xml': contentTypes(main), '_rels/.rels': '<Relationships/>', 'main.xml': '<x/>', ...more }, deflate);

describe('nhận dạng tệp đính kèm (bước 30)', () => {
  it('PDF theo chữ ký %PDF-', () => {
    expect(detectMediaType(Buffer.from('%PDF-1.7\n%âãÏÓ\n1 0 obj'))?.mime).toBe('application/pdf');
    expect(detectMediaType(Buffer.from('%PDF-1.7'))?.kind).toBe('DOCUMENT');
  });

  it('DOCX, XLSX, PPTX theo [Content_Types].xml (nén hoặc không nén)', () => {
    expect(detectOffice(office(`${OOXML}.wordprocessingml.document.main+xml`))).toBe('docx');
    expect(detectOffice(office(`${OOXML}.spreadsheetml.sheet.main+xml`))).toBe('xlsx');
    expect(detectOffice(office(`${OOXML}.presentationml.presentation.main+xml`, {}, false))).toBe('pptx');
    expect(detectMediaType(office(`${OOXML}.wordprocessingml.document.main+xml`))?.mime).toBe(
      `${OOXML}.wordprocessingml.document`,
    );
  });

  it.each([
    ['DOCM (Word có macro)', office('application/vnd.ms-word.document.macroEnabled.main+xml')],
    ['XLSM có vbaProject.bin', office(`${OOXML}.spreadsheetml.sheet.main+xml`, { 'xl/vbaProject.bin': 'VBA' })],
    ['DOTX (mẫu Word)', office(`${OOXML}.wordprocessingml.template.main+xml`)],
    ['ZIP thường', zip({ 'a.txt': 'xin chào', 'b/c.txt': 'x' })],
    ['ZIP không có [Content_Types].xml', zip({ 'word/document.xml': '<w/>' })],
    ['HTML đổi đuôi .docx', Buffer.from('<!doctype html><script>alert(1)</script>')],
    ['SVG đổi đuôi .pdf', Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')],
    ['tệp chạy được (MZ)', Buffer.concat([Buffer.from('MZ'), Buffer.alloc(200)])],
    ['ZIP cụt (chỉ phần đầu)', office(`${OOXML}.wordprocessingml.document.main+xml`).subarray(0, 40)],
  ])('từ chối %s', (_name, buf) => {
    expect(detectMediaType(buf)).toBeUndefined();
  });
});
