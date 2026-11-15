import { isIP } from 'node:net';

// Bước 44 – hàm thuần: URL nào thuộc nguồn được phép của trợ lý tìm tài liệu, IP nào là nội bộ (chống SSRF).
// Có unit test (source-rules.spec.ts). Dùng ở MỌI lần tải (cả sau mỗi chuyển hướng) và ở canUseTool của WebSearch.

export interface SourceLike {
  id: bigint;
  domain: string;
  enabled: boolean;
}

export type SourceCheck<T extends SourceLike> = { ok: true; source: T; url: URL } | { ok: false; reason: string };

export interface SourceOptions {
  // CHỈ e2e (LIBRARY_FETCH_TEST_LOOPBACK): tên miền *.localhost được dùng cổng bất kỳ (máy chủ giả; safeFetch tải bằng
  // HTTP thường tới 127.0.0.1 nên URL lưu lại vẫn là https như thật).
  testLoopback?: boolean;
}

const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

// Tên miền nguồn do thủ thư nhập: chữ thường ASCII, ít nhất hai nhãn, không phải IP, không cổng, không đường dẫn.
export function normalizeDomain(input: string): string | null {
  const d = input.trim().toLowerCase().replace(/\.$/, '');
  if (!d || d.length > 253 || isIP(d) || !/^[\x21-\x7e]+$/.test(d)) return null;
  const labels = d.split('.');
  if (labels.length < 2 || !labels.every((l) => LABEL.test(l))) return null;
  if (/^\d+$/.test(labels[labels.length - 1])) return null;
  return d;
}

// Tên máy thuộc tên miền nguồn: đúng tên miền hoặc tên miền con (không khớp chuỗi con: "evilmoet.gov.vn" ≠ "moet.gov.vn").
export const hostMatches = (host: string, domain: string): boolean => host === domain || host.endsWith(`.${domain}`);

// Nhãn punycode (xn--) chỉ được nhận khi chính tên miền nguồn có nó; nhãn khác của tên máy chứa xn-- là dấu hiệu giả mạo.
function punycodeOk(host: string, domain: string): boolean {
  const extra = host === domain ? [] : host.slice(0, -(domain.length + 1)).split('.');
  return !extra.some((l) => l.startsWith('xn--'));
}

export function sourceFor<T extends SourceLike>(raw: string, sources: readonly T[], options: SourceOptions = {}): SourceCheck<T> {
  if (typeof raw !== 'string' || raw.length > 1000) return { ok: false, reason: 'URL quá dài hoặc không hợp lệ' };
  // Ký tự ngoài ASCII trong phần tên máy (trước khi URL tự đổi sang punycode) bị từ chối.
  const hostPart = /^[a-z]+:\/\/([^/?#]*)/i.exec(raw.trim())?.[1] ?? '';
  if (/[^\x21-\x7e]/.test(hostPart)) return { ok: false, reason: 'Tên miền chứa ký tự lạ' };
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'URL không hợp lệ' };
  }
  if (url.username || url.password) return { ok: false, reason: 'URL không được chứa thông tin đăng nhập' };
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const loopback = !!options.testLoopback && host.endsWith('.localhost');
  if (url.protocol !== 'https:') return { ok: false, reason: 'Chỉ nhận địa chỉ https' };
  if (url.port && url.port !== '443' && !loopback) return { ok: false, reason: 'Không nhận cổng lạ' };
  if (isIP(host.replace(/^\[|\]$/g, '')) || host.startsWith('[')) return { ok: false, reason: 'Không nhận địa chỉ IP viết trực tiếp' };
  const source = sources
    .filter((s) => hostMatches(host, s.domain))
    .sort((a, b) => b.domain.length - a.domain.length)[0];
  if (!source) return { ok: false, reason: 'Tên miền không nằm trong danh sách nguồn được phép' };
  if (!punycodeOk(host, source.domain)) return { ok: false, reason: 'Tên miền chứa ký tự lạ (punycode)' };
  if (!source.enabled) return { ok: false, reason: 'Nguồn này đang tắt' };
  url.hash = '';
  return { ok: true, source, url };
}

// ───────────── IP nội bộ ─────────────

const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

const v4Number = (ip: string) => ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);

function v4Blocked(ip: string): boolean {
  const n = v4Number(ip);
  return V4_BLOCKED.some(([base, bits]) => {
    const size = 2 ** (32 - bits);
    const start = v4Number(base);
    return n >= start && n < start + size;
  });
}

// Mở rộng IPv6 về 8 nhóm 16 bit (nhận cả dạng có IPv4 ở cuối).
function v6Groups(ip: string): number[] | null {
  let text = ip.toLowerCase().split('%')[0];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(text);
  if (v4) {
    if (isIP(v4[1]) !== 4) return null;
    const n = v4Number(v4[1]);
    text = text.slice(0, -v4[1].length) + `${(n >>> 16).toString(16)}:${(n & 0xffff).toString(16)}`;
  }
  const [head, tail] = text.split('::');
  const part = (s: string | undefined) => (s ? s.split(':').filter((x) => x !== '') : []);
  const a = part(head);
  const b = part(tail);
  const missing = 8 - a.length - b.length;
  if (text.includes('::') ? missing < 0 : missing !== 0) return null;
  const groups = [...a, ...Array<string>(text.includes('::') ? missing : 0).fill('0'), ...b].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => Number.isInteger(g) && g >= 0 && g <= 0xffff) ? groups : null;
}

// IP không được tải tới: nội bộ, loopback, link-local, multicast, dải tài liệu/thử nghiệm, IPv4 nằm trong IPv6 (mapped, NAT64).
export function isBlockedIp(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return v4Blocked(ip);
  if (family !== 6) return true;
  const g = v6Groups(ip);
  if (!g) return true;
  const embeddedV4 = () => `${g[6] >> 8}.${g[6] & 0xff}.${g[7] >> 8}.${g[7] & 0xff}`;
  if (g.every((x) => x === 0)) return true; // ::
  if (g.slice(0, 7).every((x) => x === 0) && g[7] === 1) return true; // ::1
  if (g.slice(0, 5).every((x) => x === 0) && (g[5] === 0xffff || g[5] === 0)) return v4Blocked(embeddedV4()); // ::ffff:a.b.c.d, ::a.b.c.d
  if (g[0] === 0x64 && g[1] === 0xff9b) return v4Blocked(embeddedV4()); // 64:ff9b::/96 (NAT64)
  if ((g[0] & 0xfe00) === 0xfc00) return true; // fc00::/7
  if ((g[0] & 0xffc0) === 0xfe80) return true; // fe80::/10
  if ((g[0] & 0xff00) === 0xff00) return true; // ff00::/8
  if (g[0] === 0x2001 && g[1] === 0x0db8) return true; // 2001:db8::/32
  if (g[0] === 0x2002) return v4Blocked(`${g[1] >> 8}.${g[1] & 0xff}.${g[2] >> 8}.${g[2] & 0xff}`); // 6to4
  return false;
}
