import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import type { LibraryAllowedSource } from '../../generated/prisma/client.js';
import { detectPrivateType, type PrivateFileType } from '../../infrastructure/storage/private-types.js';
import { LibrarySourcesService } from './library-sources.service.js';
import { FILE_MAX_BYTES, HTML_MAX_BYTES, safeFetch, SafeFetchError } from './safe-fetch.js';
import { cleanSourceError, htmlToText, looksLikeFile, pickLinks } from './scout-rules.js';
import { sourceFor } from './source-rules.js';

// Bước 46: chữ trang đưa cho scout theo đoạn (SCOUT_PAGE_CHUNK, xem library-scout.tools.ts); liên kết ≤ SCOUT_PAGE_LINKS.
// Bộ nhớ đệm trang của MỘT lượt (key = URL đã yêu cầu và URL cuối sau chuyển hướng): đọc tiếp hay kiểm trích dẫn không tải lại.
export type PageCache = Map<string, SourcePage>;

export interface SourcePage {
  url: string;
  source: LibraryAllowedSource;
  title: string;
  // Toàn bộ chữ (để code kiểm trích dẫn); scout chỉ nhận từng đoạn.
  text: string;
  links: { url: string; text: string; file: boolean }[];
}

export interface SourceFile {
  url: string;
  source: LibraryAllowedSource;
  type: PrivateFileType;
  body: Buffer;
  sha256: string;
}

export const sha256 = (body: Buffer) => createHash('sha256').update(body).digest('hex');

// Bước 45 – sức khoẻ nguồn trong MỘT lượt tìm: đếm lần đọc được/lỗi theo nguồn, ghi CSDL một lần khi lượt xong
// (LibrarySourcesService.recordHealth), không ghi mỗi request.
export interface SourceTallyEntry {
  sourceId: bigint;
  name: string;
  ok: number;
  fail: number;
  lastError: string | null;
}

export class SourceTally {
  readonly entries = new Map<string, SourceTallyEntry>();

  private entry(source: { id: bigint; name: string }): SourceTallyEntry {
    const key = source.id.toString();
    let e = this.entries.get(key);
    if (!e) {
      e = { sourceId: source.id, name: source.name, ok: 0, fail: 0, lastError: null };
      this.entries.set(key, e);
    }
    return e;
  }

  ok(source: { id: bigint; name: string }): void {
    this.entry(source).ok++;
  }

  fail(source: { id: bigint; name: string }, message: string): void {
    const e = this.entry(source);
    e.fail++;
    e.lastError = cleanSourceError(message);
  }
}

// Bước 44 – mọi lần tải từ Internet của trợ lý tìm tài liệu và job theo dõi đi qua đây (safeFetch: danh sách nguồn + chống
// SSRF). Kết quả là DỮ LIỆU của trang ngoài; nơi đưa cho Claude phải gói trong khối đánh dấu.
@Injectable()
export class ScoutFetchService {
  private readonly testLoopback: boolean;

  constructor(
    private readonly sources: LibrarySourcesService,
    config: ConfigService<Env, true>,
  ) {
    this.testLoopback = config.get('LIBRARY_FETCH_TEST_LOOPBACK', { infer: true });
  }

  // URL thuộc nguồn đang bật chưa (không tải gì).
  async check(url: string) {
    return sourceFor(url, await this.sources.all(), { testLoopback: this.testLoopback });
  }

  // `tally` (bước 45): ghi đọc được/lỗi cho nguồn của URL (URL ngoài danh sách nguồn thì không ghi gì).
  // `cache` (bước 46): trang đã tải trong lượt thì trả lại, không tải lại.
  async page(url: string, tally?: SourceTally, cache?: PageCache): Promise<SourcePage> {
    const cached = cache?.get(url);
    if (cached) return cached;
    const all = await this.sources.all();
    const page = await this.tracked(url, all, tally, async () => {
      const res = await safeFetch(url, { sources: all, maxBytes: HTML_MAX_BYTES, accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5', testLoopback: this.testLoopback });
      if (res.status !== 200) throw new SafeFetchError('network', `trang trả mã ${res.status}`);
      if (!/^(text\/html|application\/xhtml\+xml|text\/plain)$/.test(res.contentType)) {
        throw new SafeFetchError('network', 'đây không phải trang HTML (có thể là tệp – dùng propose_candidate với fileUrl)');
      }
      const html = new TextDecoder('utf-8').decode(res.body);
      const parsed = res.contentType === 'text/plain' ? { title: '', text: html, links: [] } : htmlToText(html, res.url);
      // Chỉ link tệp (thuộc nguồn được phép) và link cùng nguồn với trang; bỏ trùng, ưu tiên link tệp, tối đa 40.
      const links = pickLinks(
        parsed.links.flatMap((l) => {
          const checked = sourceFor(l.url, all, { testLoopback: this.testLoopback });
          if (!checked.ok) return [];
          const file = looksLikeFile(l.url);
          return file || checked.source.id === res.source.id ? [{ ...l, file }] : [];
        }),
      );
      return { url: res.url, source: res.source, title: parsed.title, text: parsed.text, links };
    });
    cache?.set(url, page);
    cache?.set(page.url, page);
    return page;
  }

  // Tệp tài liệu: nhận dạng loại thật bằng magic bytes (PDF, MP3, MP4/WebM), băm SHA-256.
  async file(url: string, tally?: SourceTally): Promise<SourceFile> {
    const all = await this.sources.all();
    return this.tracked(url, all, tally, async () => {
      const res = await safeFetch(url, { sources: all, maxBytes: FILE_MAX_BYTES, testLoopback: this.testLoopback });
      if (res.status !== 200) throw new SafeFetchError('network', `tệp trả mã ${res.status}`);
      const type = detectPrivateType(res.body);
      if (!type) throw new SafeFetchError('network', 'tệp không phải PDF, MP3, MP4 hoặc WebM');
      return { url: res.url, source: res.source, type, body: res.body, sha256: sha256(res.body) };
    });
  }

  private async tracked<T extends { source: LibraryAllowedSource }>(url: string, all: LibraryAllowedSource[], tally: SourceTally | undefined, load: () => Promise<T>): Promise<T> {
    try {
      const result = await load();
      tally?.ok(result.source);
      return result;
    } catch (err) {
      const checked = tally ? sourceFor(url, all, { testLoopback: this.testLoopback }) : null;
      if (checked?.ok && !(err instanceof SafeFetchError && err.code === 'blocked')) {
        tally!.fail(checked.source, err instanceof Error ? err.message : String(err));
      }
      throw err;
    }
  }

  // Theo dõi sau khi đăng: mã trạng thái và băm nội dung (lỗi mạng → 'error', không kết luận).
  async probe(url: string): Promise<{ status: number | 'error'; sha256: string | null }> {
    try {
      const res = await safeFetch(url, { sources: await this.sources.all(), maxBytes: FILE_MAX_BYTES, testLoopback: this.testLoopback });
      return { status: res.status, sha256: res.status === 200 ? sha256(res.body) : null };
    } catch (err) {
      // Nguồn bị gỡ khỏi danh sách/tắt không phải link chết: không kết luận.
      return { status: err instanceof SafeFetchError && err.code === 'too_large' ? 200 : 'error', sha256: null };
    }
  }
}
