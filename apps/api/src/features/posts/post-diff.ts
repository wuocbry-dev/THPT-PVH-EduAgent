import type { PostDiffKind } from '@pvh/shared';
import { stripHtml } from '../../common/utils/sanitize-content.js';

// So sánh hai phiên bản bài viết theo đoạn (bước 36). Nội dung đã qua sanitizeContent nên là HTML gọn gồm các khối cấp
// cao nhất (p, h2, ul, figure, table, …). Hàm thuần, có unit test (post-diff.spec.ts).

const VOID = new Set(['img', 'br', 'hr', 'source', 'col', 'wbr']);
const TAG = /<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b[^>]*?(\/?)>/g;

// Tách HTML thành các khối cấp cao nhất (giữ nguyên HTML của từng khối).
export function topLevelBlocks(html: string): string[] {
  const blocks: string[] = [];
  let depth = 0;
  let start = 0;
  let last = 0;
  for (const m of html.matchAll(TAG)) {
    const [whole, closing, rawName, selfClosing] = m;
    const name = rawName!.toLowerCase();
    const at = m.index!;
    if (depth === 0 && at > last) {
      const text = html.slice(last, at);
      if (text.trim()) blocks.push(text);
    }
    if (depth === 0) start = at;
    if (VOID.has(name) || selfClosing) {
      if (depth === 0) blocks.push(whole!);
    } else if (closing) {
      depth = Math.max(0, depth - 1);
      if (depth === 0) blocks.push(html.slice(start, at + whole!.length));
    } else {
      depth++;
    }
    last = at + whole!.length;
  }
  if (depth === 0 && last < html.length && html.slice(last).trim()) blocks.push(html.slice(last));
  if (depth > 0) blocks.push(html.slice(start));
  return blocks;
}

// Chữ thuần của một khối để so sánh và hiển thị; khối chỉ có ảnh/video/YouTube thì mô tả ngắn để vẫn thấy thay đổi.
export function blockText(block: string): string {
  const text = stripHtml(block).replace(/\s+/g, ' ').trim();
  if (text) return text;
  const media = /data-media-id="(\d+)"/.exec(block)?.[1];
  if (/<img\b/i.test(block)) return `[Ảnh${media ? ` #${media}` : ''}]`;
  if (/<video\b/i.test(block)) return `[Video${media ? ` #${media}` : ''}]`;
  const yt = /data-youtube-id="([\w-]+)"/.exec(block)?.[1];
  if (yt) return `[YouTube ${yt}]`;
  if (/<hr\b/i.test(block)) return '[Đường kẻ]';
  return '';
}

const MAX_BLOCKS = 2000;

// Khác biệt theo đoạn bằng dãy con chung dài nhất: đoạn giữ nguyên, đoạn thêm ở bản sau, đoạn bỏ khỏi bản trước.
export function diffBlocks(fromHtml: string, toHtml: string): { kind: PostDiffKind; text: string }[] {
  const a = topLevelBlocks(fromHtml).map(blockText).filter(Boolean).slice(0, MAX_BLOCKS);
  const b = topLevelBlocks(toHtml).map(blockText).filter(Boolean).slice(0, MAX_BLOCKS);
  const n = a.length;
  const m = b.length;
  // lcs[i][j] = độ dài dãy con chung dài nhất của a[i..] và b[j..]
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: { kind: PostDiffKind; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: 'same', text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ kind: 'removed', text: a[i++]! });
    } else {
      out.push({ kind: 'added', text: b[j++]! });
    }
  }
  while (i < n) out.push({ kind: 'removed', text: a[i++]! });
  while (j < m) out.push({ kind: 'added', text: b[j++]! });
  return out;
}

// Id media mà một phiên bản tham chiếu (trong nội dung và tệp đính kèm); ảnh đại diện so theo URL ở chỗ gọi.
export function revisionMediaIds(content: string, attachments: { mediaId: string }[]): string[] {
  const ids = [...content.matchAll(/data-media-id="(\d+)"/g)].map((m) => m[1]!);
  return [...new Set([...ids, ...attachments.map((a) => a.mediaId)])];
}
