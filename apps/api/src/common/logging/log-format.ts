import { sanitizeErrorMessage } from '../utils/sanitize-error.js';

// Định dạng log khi chạy dev (hàm thuần, có unit test ở log-format.spec.ts). Production không dùng file này: main.ts giữ
// ConsoleLogger JSON để công cụ thu log đọc được.

export const LOG_LEVELS = ['error', 'warn', 'log', 'debug'] as const;
export type LogLevelName = (typeof LOG_LEVELS)[number];
export type LineLevel = 'fatal' | 'error' | 'warn' | 'log' | 'debug' | 'verbose';

export const ACCESS_MODES = ['all', 'problems', 'off'] as const;
export type AccessMode = (typeof ACCESS_MODES)[number];

// Mức nào được in với LOG_LEVEL đã chọn. ERROR/FATAL luôn in.
const RANK: Record<LineLevel, number> = { fatal: 0, error: 0, warn: 1, log: 2, debug: 3, verbose: 3 };
export function levelEnabled(line: LineLevel, setting: LogLevelName): boolean {
  return RANK[line] <= RANK[setting];
}

// ── Màu ANSI ──

const CODES = { red: 31, green: 32, yellow: 33, blue: 34, magenta: 35, cyan: 36, gray: 90, bold: 1, dim: 2 } as const;
export type Color = keyof typeof CODES;
export type Paint = (text: string, ...colors: Color[]) => string;

export function painter(enabled: boolean): Paint {
  return (text, ...colors) => (enabled && colors.length ? `${colors.map((c) => `\x1b[${CODES[c]}m`).join('')}${text}\x1b[0m` : text);
}

// Có tô màu không: NO_COLOR luôn tắt; FORCE_COLOR (concurrently tự đặt khi terminal có màu) bật; còn lại theo TTY.
export function colorEnabled(env: NodeJS.ProcessEnv, isTTY: boolean | undefined): boolean {
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '' && env.FORCE_COLOR !== '0' && env.FORCE_COLOR !== 'false') return true;
  return !!isTTY;
}

// ── Một dòng log ──

// Giờ Việt Nam dạng HH:mm:ss (không ngày, không PID).
const TIME = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
export function formatTime(date: Date): string {
  return TIME.format(date);
}

const LABEL: Record<LineLevel, string> = { fatal: 'FATAL', error: 'ERROR', warn: 'WARN', log: 'LOG', debug: 'DEBUG', verbose: 'DEBUG' };
const LABEL_COLOR: Record<LineLevel, Color[]> = {
  fatal: ['red', 'bold'],
  error: ['red', 'bold'],
  warn: ['yellow', 'bold'],
  log: ['gray'],
  debug: ['magenta'],
  verbose: ['magenta'],
};
// Phần đầu dòng "HH:mm:ss  LEVEL  " rộng cố định; dòng tiếp theo (stack, nhiều dòng) thụt đúng bằng độ rộng này.
export const PREFIX_WIDTH = 8 + 2 + 5 + 2;

export function formatLine(input: { time: Date; level: LineLevel; context?: string; message: string }, paint: Paint): string {
  const time = paint(formatTime(input.time), 'gray');
  const label = paint(LABEL[input.level].padEnd(5), ...LABEL_COLOR[input.level]);
  const context = input.context ? `${paint(`[${input.context}]`, 'cyan')}  ` : '';
  const isError = input.level === 'error' || input.level === 'fatal';
  // Bỏ dòng trống và khoảng trắng cuối dòng (thông điệp nhiều dòng của Prisma có nhiều dòng trống).
  const [first = '', ...rest] = input.message
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, i) => i === 0 || l.trim());
  const body = isError ? paint(first, 'red') : first;
  const indent = ' '.repeat(PREFIX_WIDTH + 2);
  return [`${time}  ${label}  ${context}${body}`, ...rest.map((line) => `${indent}${line}`)].join('\n');
}

// ── Stack trace ──

const LIBRARY_FRAME = /node_modules|node:internal|\(node:|^at (async )?(Promise|new Promise|processTicksAndRejections)\b/;

// Chỉ giữ dòng "at …" của mã dự án (bỏ dòng thông điệp: đã có ở tiêu đề, và có thể chứa dữ liệu nhạy cảm), đường dẫn tương
// đối với thư mục chạy, tối đa `max` dòng; báo số dòng thư viện/Node đã ẩn.
export function trimStack(stack: string | undefined, cwd: string, max = 10): string[] {
  if (!stack) return [];
  const frames = stack
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.startsWith('at '));
  const root = cwd.replace(/\\/g, '/').replace(/\/$/, '');
  const own: string[] = [];
  let hidden = 0;
  for (const frame of frames) {
    if (LIBRARY_FRAME.test(frame)) {
      hidden++;
      continue;
    }
    if (own.length >= max) {
      hidden++;
      continue;
    }
    own.push(frame.replace(/file:\/\/\/?/g, '').replace(/\\/g, '/').split(`${root}/`).join('').replace(/^\/(?=[A-Za-z]:)/, ''));
  }
  if (hidden > 0) own.push(`… ẩn ${hidden} dòng của thư viện/Node`);
  return own;
}

// Thông điệp ngắn của một lỗi để in: dòng có nội dung đầu tiên (lỗi Prisma bắt đầu bằng dòng trống), đã làm sạch, kèm mã
// lỗi hệ thống nếu có (vd. ECONNREFUSED, P2002) vì nhiều lỗi hạ tầng chỉ nói rõ ở mã.
export function describeError(error: unknown): string {
  // Lỗi kết nối của Node (thử cả IPv6 và IPv4) là AggregateError với message rỗng: lấy lỗi con đầu tiên.
  if (error instanceof AggregateError && !error.message && error.errors[0] instanceof Error) {
    const inner = error.errors[0] as Error & { code?: unknown };
    const code = (error as { code?: unknown }).code ?? inner.code;
    return `${sanitizeErrorMessage(inner.message)}${typeof code === 'string' && code && !inner.message.includes(code) ? ` [${code}]` : ''}`;
  }
  const message = error instanceof Error ? error.message : String(error);
  const first = message.split('\n').find((l) => l.trim()) ?? '';
  const code = (error as { code?: unknown } | null)?.code;
  const name = error instanceof Error && error.name !== 'Error' ? `${error.name}: ` : '';
  return `${name}${sanitizeErrorMessage(first)}${typeof code === 'string' && code && !first.includes(code) ? ` [${code}]` : ''}`;
}

// Tiêu đề lỗi 5xx của một request: mã + route + thông điệp đã làm sạch (không URL, token, email, chuỗi giống khoá).
export function formatHttpErrorTitle(input: { method: string; path: string; status: number; error: unknown }): string {
  return `✖ ${input.status} ${input.method} ${input.path} — ${describeError(input.error)}`;
}

// ── Access log ──

export function isLocalIp(ip: string | undefined): boolean {
  return !ip || ip === '::1' || ip === '127.0.0.1' || ip === '::ffff:127.0.0.1' || ip === 'localhost';
}

export interface AccessEntry {
  method: string;
  path: string; // đã bỏ query string
  status: number;
  ms: number;
  ip?: string;
  user?: string;
}

// Mức log của một request: 5xx ERROR, 4xx và request chậm WARN, còn lại LOG. null = không in (theo LOG_ACCESS).
export function accessLevel(entry: Pick<AccessEntry, 'status' | 'ms'>, mode: AccessMode, slowMs: number): LineLevel | null {
  if (mode === 'off') return null;
  if (entry.status >= 500) return 'error';
  if (entry.status >= 400 || entry.ms >= slowMs) return 'warn';
  return mode === 'all' ? 'log' : null;
}

const METHOD_WIDTH = 6;
const PATH_WIDTH = 42;

// `GET    /api/academic/me                            200    54ms  user=15380` – cột thẳng hàng, mã tô màu theo nhóm.
export function formatAccess(entry: AccessEntry, slowMs: number, paint: Paint): string {
  const statusColor: Color = entry.status >= 500 ? 'red' : entry.status >= 400 ? 'yellow' : entry.status >= 300 ? 'cyan' : 'green';
  const ms = Math.round(entry.ms);
  const slow = ms >= slowMs;
  const parts = [
    paint(entry.method.padEnd(METHOD_WIDTH), 'bold'),
    entry.path.length >= PATH_WIDTH ? `${entry.path} ` : entry.path.padEnd(PATH_WIDTH),
    paint(String(entry.status), statusColor, 'bold'),
    paint(`${ms}ms`.padStart(7), ...(slow ? (['yellow', 'bold'] as Color[]) : (['gray'] as Color[]))),
  ];
  if (slow) parts.push(paint('SLOW', 'yellow', 'bold'));
  if (entry.user) parts.push(paint(`user=${entry.user}`, 'gray'));
  if (!isLocalIp(entry.ip)) parts.push(paint(`ip=${entry.ip}`, 'gray'));
  return parts.join(' ').replace(/ +$/, '');
}

// ── Khối khởi động ──

export interface StartupInfo {
  seconds: number;
  url: string;
  routes: number;
  env: string;
  logLevel: LogLevelName;
  access: AccessMode;
  slowMs: number;
  postgres: { ok: boolean; detail: string };
  redis: { ok: boolean | null; detail: string }; // null = không cấu hình
  telegram: string;
  storage: string;
  extras: string[];
}

export function formatStartupBanner(info: StartupInfo, paint: Paint): string {
  const mark = (ok: boolean | null) => (ok === null ? paint('–', 'gray') : ok ? paint('✓', 'green', 'bold') : paint('✗', 'red', 'bold'));
  const row = (label: string, value: string) => `  ${paint(label.padEnd(12), 'gray')} ${value}`;
  const rule = paint('─'.repeat(64), 'gray');
  return [
    rule,
    `  ${paint('PVH-EduAgent API', 'green', 'bold')} sẵn sàng sau ${info.seconds.toFixed(1).replace('.', ',')} giây`,
    row('Địa chỉ', `${info.url}  ${paint(`(${info.routes} route)`, 'gray')}`),
    row('Môi trường', `${info.env} · LOG_LEVEL=${info.logLevel} · LOG_ACCESS=${info.access} · chậm ≥ ${info.slowMs}ms`),
    row('PostgreSQL', `${mark(info.postgres.ok)} ${info.postgres.detail}`),
    row('Redis', `${mark(info.redis.ok)} ${info.redis.detail}`),
    row('Telegram', info.telegram),
    row('Lưu trữ', info.storage),
    ...(info.extras.length ? [row('Khác', info.extras.join(' · '))] : []),
    rule,
  ].join('\n');
}

// Địa chỉ CSDL để hiện ra màn hình: chỉ tên CSDL @ máy:cổng, không bao giờ tài khoản/mật khẩu.
export function describeDatabaseUrl(url: string | undefined): string {
  if (!url) return 'chưa cấu hình';
  try {
    const u = new URL(url);
    return `${u.pathname.replace(/^\//, '') || '?'} @ ${u.hostname}:${u.port || '5432'}`;
  } catch {
    return 'địa chỉ không hợp lệ';
  }
}

export function describeRedisUrl(url: string | undefined): string {
  if (!url) return 'tắt (chưa đặt REDIS_URL)';
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || '6379'}`;
  } catch {
    return 'địa chỉ không hợp lệ';
  }
}
