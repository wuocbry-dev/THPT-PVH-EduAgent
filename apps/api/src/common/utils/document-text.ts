import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { Worker } from 'node:worker_threads';
import { DOCUMENT_MAX_PAGES, DOCUMENT_READ_TIMEOUT_MS, DOCUMENT_TEXT_MAX_CHARS } from '@pvh/shared';
import { Parser } from 'htmlparser2';
import { readZipPart } from '../../infrastructure/storage/office-zip.js';

// Bước 39 – đọc CHỮ của tài liệu người dùng gửi cho Trợ lý AI (viết bài từ biên bản, kế hoạch…), ở máy chủ.
// - PDF: thư viện `unpdf` (pdf.js của Mozilla) chạy trong worker thread riêng, có hạn thời gian và giới hạn bộ nhớ;
//   quá hạn thì huỷ worker nên tệp lỗi/độc không làm treo API. Chỉ đọc DOCUMENT_MAX_PAGES trang đầu.
// - DOCX: tự đọc word/document.xml bằng bộ đọc ZIP có giới hạn giải nén; từ chối XML có <!DOCTYPE/<!ENTITY (bom thực thể).
// - Không OCR: tệp scan (gần như không có chữ) báo rõ.
// Chữ trả về là DỮ LIỆU; nơi dùng phải đặt nó trong khối đánh dấu, không bao giờ coi là chỉ dẫn.

export type DocumentTextErrorCode = 'unsupported' | 'scanned' | 'unreadable' | 'too_large' | 'unsafe';

const ERROR_TEXT: Record<DocumentTextErrorCode, string> = {
  unsupported: 'Chỉ đọc được chữ trong tệp PDF và Word (.docx)',
  scanned: 'Tệp không có lớp chữ (có thể là bản scan/ảnh chụp); hệ thống chưa đọc được chữ từ ảnh',
  unreadable: 'Không đọc được tệp (tệp lỗi hoặc đọc quá lâu)',
  too_large: 'Tệp có phần nội dung quá lớn, không đọc được',
  unsafe: 'Tệp Word có cấu trúc không an toàn (khai báo DOCTYPE/ENTITY), không đọc',
};

export class DocumentTextError extends Error {
  constructor(readonly code: DocumentTextErrorCode) {
    super(ERROR_TEXT[code]);
  }
}

export interface DocumentText {
  text: string;
  // Số trang của tệp (PDF) và số trang đã đọc; DOCX không có trang (null).
  pages: number | null;
  pagesRead: number | null;
  truncated: boolean;
}

export interface ReadOptions {
  timeoutMs?: number;
  maxChars?: number;
  maxPages?: number;
}

const PDF = 'application/pdf';
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
// word/document.xml sau giải nén tối đa 8 MB (vài trăm trang chữ).
const DOCX_XML_MAX_BYTES = 8 * 1024 * 1024;
// Ít hơn số ký tự (không tính khoảng trắng) này thì coi là không có lớp chữ.
const MIN_TEXT_CHARS = 20;

export async function readDocumentText(buffer: Buffer, mimeType: string, options: ReadOptions = {}): Promise<DocumentText> {
  const maxChars = options.maxChars ?? DOCUMENT_TEXT_MAX_CHARS;
  if (mimeType === DOCX) return finish(docxText(buffer), null, null, maxChars);
  if (mimeType === PDF) {
    const pdf = await pdfText(buffer, options.timeoutMs ?? DOCUMENT_READ_TIMEOUT_MS, options.maxPages ?? DOCUMENT_MAX_PAGES, maxChars);
    return finish(pdf.pages.join('\n\n'), pdf.total, pdf.pages.length, maxChars, pdf.pages.length < pdf.total);
  }
  throw new DocumentTextError('unsupported');
}

export const canReadText = (mimeType: string): boolean => mimeType === PDF || mimeType === DOCX;

// Bước 41: chữ của TỪNG TRANG một tệp PDF (lập chỉ mục Thư viện số cho Trợ lý học tập). Cùng worker có hạn thời gian và giới
// hạn bộ nhớ như readDocumentText, giới hạn lớn hơn vì sách giáo khoa dài; chạy trong hàng đợi, không trên luồng xử lý request.
export async function readPdfPages(
  buffer: Buffer,
  options: { timeoutMs: number; maxPages: number; maxChars: number; memoryMb?: number },
): Promise<{ total: number; pages: string[] }> {
  const pdf = await pdfText(buffer, options.timeoutMs, options.maxPages, options.maxChars, options.memoryMb);
  const pages = pdf.pages.map(cleanText);
  if (pages.join('').replace(/\s/g, '').length < MIN_TEXT_CHARS) throw new DocumentTextError('scanned');
  return { total: pdf.total, pages };
}

function finish(raw: string, pages: number | null, pagesRead: number | null, maxChars: number, pageCut = false): DocumentText {
  const clean = cleanText(raw);
  if (clean.replace(/\s/g, '').length < MIN_TEXT_CHARS) throw new DocumentTextError('scanned');
  const truncated = pageCut || clean.length > maxChars;
  return { text: clean.slice(0, maxChars), pages, pagesRead, truncated };
}

// Bỏ ký tự điều khiển (trừ xuống dòng, tab), gộp khoảng trắng thừa và dòng trống liên tiếp.
export function cleanText(text: string): string {
  return Array.from(text, (ch) => {
    const code = ch.charCodeAt(0);
    return (code < 32 && ch !== '\n' && ch !== '\t') || (code >= 0x7f && code < 0xa0) ? ' ' : ch;
  })
    .join('')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

// ───────────── DOCX ─────────────

// Chữ trong word/document.xml: <w:t> theo thứ tự, <w:tab> → tab, <w:br>/<w:cr> → xuống dòng, hết đoạn <w:p> → xuống dòng,
// hết ô bảng <w:tc> → tab. Bỏ chữ đã xoá (<w:delText>) và mã trường (<w:instrText>).
export function docxText(buffer: Buffer): string {
  const part = readZipPart(buffer, 'word/document.xml', DOCX_XML_MAX_BYTES);
  if (part === 'missing') throw new DocumentTextError('unreadable');
  if (part === 'too_large') throw new DocumentTextError('too_large');
  const xml = part.toString('utf8');
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw new DocumentTextError('unsafe');
  return xmlText(xml);
}

function xmlText(xml: string): string {
  const out: string[] = [];
  let inText = 0;
  const parser = new Parser(
    {
      onopentag(name) {
        if (name === 'w:t') inText++;
        else if (name === 'w:tab') out.push('\t');
        else if (name === 'w:br' || name === 'w:cr') out.push('\n');
      },
      ontext(text) {
        if (inText > 0) out.push(text);
      },
      onclosetag(name) {
        if (name === 'w:t') inText = Math.max(0, inText - 1);
        else if (name === 'w:p') out.push('\n');
        else if (name === 'w:tc') out.push('\t');
      },
    },
    // xmlMode: không xử lý như HTML; decodeEntities chỉ giải mã thực thể XML chuẩn (&amp;…), không có DTD.
    { xmlMode: true, decodeEntities: true },
  );
  parser.write(xml);
  parser.end();
  return out.join('');
}

// ───────────── PDF ─────────────

// Mã của worker: nạp `unpdf` theo đường dẫn tuyệt đối (truyền qua workerData), đọc chữ từng trang tới giới hạn.
const PDF_WORKER = `
const { parentPort, workerData } = require('node:worker_threads');
(async () => {
  try {
    const { getDocumentProxy } = await import(workerData.lib);
    const pdf = await getDocumentProxy(new Uint8Array(workerData.data), { isEvalSupported: false, disableFontFace: true });
    const total = pdf.numPages;
    const pages = [];
    let length = 0;
    for (let i = 1; i <= Math.min(total, workerData.maxPages) && length < workerData.maxChars; i++) {
      const page = await pdf.getPage(i);
      const content = await page.getTextContent();
      const text = content.items.map((it) => ('str' in it ? it.str + (it.hasEOL ? '\\n' : '') : '')).join('');
      pages.push(text);
      length += text.length;
    }
    parentPort.postMessage({ ok: true, total, pages });
  } catch (err) {
    parentPort.postMessage({ ok: false });
  }
})();
`;

let unpdfUrl: string | undefined;
const unpdfLocation = () => (unpdfUrl ??= pathToFileURL(createRequire(import.meta.url).resolve('unpdf')).href);

function pdfText(buffer: Buffer, timeoutMs: number, maxPages: number, maxChars: number, memoryMb = 256): Promise<{ total: number; pages: string[] }> {
  return new Promise((resolve, reject) => {
    const data = new Uint8Array(buffer).buffer;
    const worker = new Worker(PDF_WORKER, {
      eval: true,
      workerData: { lib: unpdfLocation(), data, maxPages, maxChars },
      transferList: [data],
      // Tệp PDF độc (ảnh khổng lồ, vòng lặp) không được ăn hết bộ nhớ của API.
      resourceLimits: { maxOldGenerationSizeMb: memoryMb, maxYoungGenerationSizeMb: 64 },
      stdout: true,
      stderr: true,
    });
    let settled = false;
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate();
      fn();
    };
    const timer = setTimeout(() => done(() => reject(new DocumentTextError('unreadable'))), timeoutMs);
    worker.once('message', (msg: { ok: boolean; total?: number; pages?: string[] }) =>
      done(() => (msg.ok && msg.pages ? resolve({ total: msg.total ?? msg.pages.length, pages: msg.pages }) : reject(new DocumentTextError('unreadable')))),
    );
    worker.once('error', () => done(() => reject(new DocumentTextError('unreadable'))));
    worker.once('exit', () => done(() => reject(new DocumentTextError('unreadable'))));
  });
}
