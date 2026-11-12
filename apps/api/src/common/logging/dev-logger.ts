import type { LoggerService } from '@nestjs/common';
import { describeError, formatLine, levelEnabled, PREFIX_WIDTH, trimStack, type LineLevel, type LogLevelName, type Paint } from './log-format.js';

// Ngữ cảnh khởi động của Nest in mỗi module/controller/route một dòng: không in, chỉ đếm số route cho khối khởi động.
const QUIET_CONTEXTS = new Set(['InstanceLoader', 'RoutesResolver', 'RouterExplorer', 'NestFactory', 'NestApplication']);

// Logger khi chạy dev (main.ts): `HH:mm:ss  LEVEL  [Ngữ cảnh]  nội dung`, giờ Việt Nam, có màu theo mức, lọc theo LOG_LEVEL
// (ERROR luôn in). Lỗi kèm stack thì in stack đã cắt dòng thư viện, thụt vào dưới tiêu đề. Production dùng ConsoleLogger JSON.
export class DevLogger implements LoggerService {
  routes = 0;
  // Dòng lặp y hệt (cùng mức, ngữ cảnh, nội dung) trong cửa sổ REPEAT_WINDOW_MS: chỉ in lần đầu, đếm các lần sau
  // (vd. Redis tắt: mỗi hàng đợi/worker báo lỗi kết nối nhiều lần mỗi giây).
  private readonly repeats = new Map<string, { since: number; count: number; level: LineLevel; context?: string; text: string }>();
  private timer?: NodeJS.Timeout;

  constructor(
    private options: {
      level: LogLevelName;
      paint: Paint;
      cwd?: string;
      out?: (line: string) => void;
      err?: (line: string) => void;
      now?: () => number;
      repeatWindowMs?: number;
    },
  ) {}

  log(message: unknown, ...params: unknown[]): void {
    this.write('log', message, params);
  }
  warn(message: unknown, ...params: unknown[]): void {
    this.write('warn', message, params);
  }
  debug(message: unknown, ...params: unknown[]): void {
    this.write('debug', message, params);
  }
  verbose(message: unknown, ...params: unknown[]): void {
    this.write('verbose', message, params);
  }
  error(message: unknown, ...params: unknown[]): void {
    this.write('error', message, params);
  }
  fatal(message: unknown, ...params: unknown[]): void {
    this.write('fatal', message, params);
  }

  setLevel(level: LogLevelName): void {
    this.options.level = level;
  }

  // In nguyên khối (khởi động) không qua lọc mức.
  print(block: string): void {
    (this.options.out ?? defaultOut)(block);
  }

  private write(level: LineLevel, message: unknown, params: unknown[]): void {
    // Nest gọi (message, context) hoặc với lỗi (message, stack, context); context luôn là tham số cuối kiểu chuỗi.
    let context: string | undefined;
    let stack: string | undefined;
    const rest = [...params];
    if (rest.length && typeof rest[rest.length - 1] === 'string') {
      const last = rest[rest.length - 1] as string;
      if (!(level === 'error' && rest.length === 1 && last.includes('\n'))) context = rest.pop() as string;
    }
    if ((level === 'error' || level === 'fatal') && typeof rest[0] === 'string') stack = rest[0];

    if (context && QUIET_CONTEXTS.has(context) && level !== 'error' && level !== 'fatal') {
      if (context === 'RouterExplorer' && typeof message === 'string' && message.startsWith('Mapped {')) this.routes++;
      return;
    }
    if (!levelEnabled(level, this.options.level)) return;

    let text: string;
    if (message instanceof Error) {
      // Lỗi chưa được làm sạch: chỉ in thông điệp đã bỏ bí mật, stack lấy từ chính lỗi.
      text = describeError(message);
      stack ??= message.stack;
    } else if (typeof message === 'string') {
      text = message;
    } else {
      text = safeJson(message);
    }

    const now = this.options.now?.() ?? Date.now();
    this.flushRepeats(now);
    // Nhật ký truy cập không gộp: mỗi request là một sự kiện, hai request giống hệt vẫn in đủ.
    if (context !== 'HTTP') {
      const key = `${level}|${context ?? ''}|${text}`;
      const seen = this.repeats.get(key);
      if (seen) {
        seen.count++;
        return;
      }
      this.repeats.set(key, { since: now, count: 0, level, context, text });
      this.timer ??= setInterval(() => this.flushRepeats(), 10_000).unref();
    }

    const lines = [formatLine({ time: new Date(now), level, context, message: text }, this.options.paint)];
    const frames = trimStack(stack, this.options.cwd ?? process.cwd());
    const indent = ' '.repeat(PREFIX_WIDTH + 4);
    for (const frame of frames) lines.push(this.options.paint(`${indent}${frame}`, 'gray'));
    const output = level === 'error' || level === 'fatal' ? (this.options.err ?? defaultErr) : (this.options.out ?? defaultOut);
    output(lines.join('\n'));
  }

  // Hết cửa sổ: báo số lần đã ẩn (nếu có) bằng một dòng, rồi cho phép in lại thông điệp đó.
  flushRepeats(now = this.options.now?.() ?? Date.now()): void {
    const window = this.options.repeatWindowMs ?? REPEAT_WINDOW_MS;
    for (const [key, r] of this.repeats) {
      if (now - r.since < window) continue;
      this.repeats.delete(key);
      if (r.count === 0) continue;
      const summary = `↻ lặp lại ${r.count} lần trong ${Math.round(window / 1000)} giây: ${r.text.split('\n')[0]}`;
      const line = formatLine({ time: new Date(now), level: r.level, context: r.context, message: summary }, this.options.paint);
      (r.level === 'error' || r.level === 'fatal' ? (this.options.err ?? defaultErr) : (this.options.out ?? defaultOut))(line);
    }
  }
}

const REPEAT_WINDOW_MS = 60_000;

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function defaultOut(line: string): void {
  process.stdout.write(`${line}\n`);
}

function defaultErr(line: string): void {
  process.stderr.write(`${line}\n`);
}
