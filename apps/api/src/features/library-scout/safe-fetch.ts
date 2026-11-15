import { lookup as dnsLookup } from 'node:dns/promises';
import type { IncomingMessage } from 'node:http';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import type { LookupFunction } from 'node:net';
import { isBlockedIp, sourceFor, type SourceLike, type SourceOptions } from './source-rules.js';

// Bước 44 – tải trang/tệp từ nguồn được phép, chống truy cập trái phép (SSRF). CHỈ dùng trong features/library-scout
// (security.e2e-spec.ts quét). Mỗi bước (kể cả sau MỖI chuyển hướng, tối đa 3):
//   - URL phải thuộc nguồn đang bật (sourceFor: https, không IP, không cổng lạ, không thông tin đăng nhập, không punycode giả);
//   - phân giải DNS rồi chặn IP nội bộ/loopback/link-local…, kết nối thẳng tới IP đã kiểm (không phân giải lại);
//   - hạn 20 giây cho cả lượt, dung lượng tối đa (HTML 2 MB, tệp 50 MB), không nén (chống bom giải nén);
//   - không gửi cookie hay thông tin cá nhân; User-Agent chung của trường.

export const FETCH_TIMEOUT_MS = 20_000;
export const HTML_MAX_BYTES = 2 * 1024 * 1024;
export const FILE_MAX_BYTES = 50 * 1024 * 1024;
export const MAX_REDIRECTS = 3;
export const SCOUT_USER_AGENT = 'PVH-ThuVienSo/1.0 (tro ly thu vien truong THPT Phan Van Hon)';

export type SafeFetchErrorCode = 'blocked' | 'timeout' | 'too_large' | 'network' | 'redirects';

const ERROR_TEXT: Record<SafeFetchErrorCode, string> = {
  blocked: 'Địa chỉ không thuộc nguồn được phép',
  timeout: 'Trang nguồn phản hồi quá lâu',
  too_large: 'Nội dung quá lớn',
  network: 'Không tải được trang nguồn',
  redirects: 'Chuyển hướng quá nhiều lần',
};

export class SafeFetchError extends Error {
  constructor(
    readonly code: SafeFetchErrorCode,
    readonly detail?: string,
  ) {
    super(detail ? `${ERROR_TEXT[code]}: ${detail}` : ERROR_TEXT[code]);
  }
}

export interface SafeResponse<T extends SourceLike> {
  status: number;
  url: string;
  source: T;
  contentType: string;
  body: Buffer;
}

export interface SafeFetchOptions<T extends SourceLike> extends SourceOptions {
  sources: readonly T[];
  maxBytes: number;
  timeoutMs?: number;
  accept?: string;
  // Thay bộ phân giải DNS (unit test).
  resolve?: (host: string) => Promise<{ address: string; family: number }[]>;
}

const defaultResolve = (host: string) => dnsLookup(host, { all: true, verbatim: true });

async function pinnedAddress(host: string, options: SafeFetchOptions<SourceLike>): Promise<{ address: string; family: number }> {
  // e2e: *.localhost luôn là 127.0.0.1 (máy chủ giả), chỉ khi cờ thử nghiệm bật.
  if (options.testLoopback && host.endsWith('.localhost')) return { address: '127.0.0.1', family: 4 };
  let addresses: { address: string; family: number }[];
  try {
    addresses = await (options.resolve ?? defaultResolve)(host);
  } catch {
    throw new SafeFetchError('network', 'không phân giải được tên miền');
  }
  if (addresses.length === 0) throw new SafeFetchError('network', 'không phân giải được tên miền');
  // Một địa chỉ nội bộ là đủ để từ chối (tránh DNS trả xen kẽ địa chỉ công khai và nội bộ).
  if (addresses.some((a) => isBlockedIp(a.address))) throw new SafeFetchError('blocked', 'tên miền trỏ tới địa chỉ nội bộ');
  return addresses[0];
}

export async function safeFetch<T extends SourceLike>(rawUrl: string, options: SafeFetchOptions<T>): Promise<SafeResponse<T>> {
  const deadline = Date.now() + (options.timeoutMs ?? FETCH_TIMEOUT_MS);
  let current = rawUrl;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const check = sourceFor(current, options.sources, options);
    if (!check.ok) throw new SafeFetchError('blocked', check.reason);
    const pinned = await pinnedAddress(check.url.hostname, options as SafeFetchOptions<SourceLike>);
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw new SafeFetchError('timeout');
    const res = await once(check.url, pinned, remaining, options);
    if (res.status >= 300 && res.status < 400 && res.location) {
      if (hop === MAX_REDIRECTS) throw new SafeFetchError('redirects');
      try {
        current = new URL(res.location, check.url).toString();
      } catch {
        throw new SafeFetchError('network', 'chuyển hướng không hợp lệ');
      }
      continue;
    }
    return { status: res.status, url: check.url.toString(), source: check.source, contentType: res.contentType, body: res.body };
  }
  throw new SafeFetchError('redirects');
}

interface RawResponse {
  status: number;
  location: string | null;
  contentType: string;
  body: Buffer;
}

function once(url: URL, pinned: { address: string; family: number }, timeoutMs: number, options: SafeFetchOptions<SourceLike>): Promise<RawResponse> {
  return new Promise((resolve, reject) => {
    const lookup: LookupFunction = (_host, opts, cb) => {
      if ((opts as { all?: boolean }).all) (cb as unknown as (e: null, a: { address: string; family: number }[]) => void)(null, [pinned]);
      else cb(null, pinned.address, pinned.family);
    };
    // e2e: máy chủ giả *.localhost nói HTTP thường (URL vẫn là https để giống nguồn thật); ngoài cờ thử nghiệm luôn TLS.
    const plain = !!options.testLoopback && url.hostname.endsWith('.localhost');
    const send = plain ? httpRequest : httpsRequest;
    const target = plain ? new URL(url.toString().replace(/^https:/, 'http:')) : url;
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    const req = send(
      target,
      {
        method: 'GET',
        lookup,
        agent: false,
        headers: {
          'User-Agent': SCOUT_USER_AGENT,
          Accept: options.accept ?? '*/*',
          'Accept-Encoding': 'identity',
          'Accept-Language': 'vi,en;q=0.5',
        },
      },
      (res: IncomingMessage) => {
        const status = res.statusCode ?? 0;
        const location = typeof res.headers.location === 'string' ? res.headers.location : null;
        const contentType = String(res.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
        if (status >= 300 && status < 400) {
          res.resume();
          finish(() => resolve({ status, location, contentType, body: Buffer.alloc(0) }));
          req.destroy();
          return;
        }
        const declared = Number(res.headers['content-length'] ?? 0);
        if (declared > options.maxBytes) {
          req.destroy();
          finish(() => reject(new SafeFetchError('too_large')));
          return;
        }
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (chunk: Buffer) => {
          size += chunk.length;
          if (size > options.maxBytes) {
            req.destroy();
            finish(() => reject(new SafeFetchError('too_large')));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => finish(() => resolve({ status, location, contentType, body: Buffer.concat(chunks) })));
        res.on('error', () => finish(() => reject(new SafeFetchError('network'))));
      },
    );
    const timer = setTimeout(() => {
      req.destroy();
      finish(() => reject(new SafeFetchError('timeout')));
    }, timeoutMs);
    req.on('error', () => finish(() => reject(new SafeFetchError('network'))));
    req.end();
  });
}
