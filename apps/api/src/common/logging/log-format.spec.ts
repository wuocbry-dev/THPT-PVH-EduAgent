import { DevLogger } from './dev-logger.js';
import {
  accessLevel,
  colorEnabled,
  describeError,
  describeDatabaseUrl,
  formatAccess,
  formatHttpErrorTitle,
  formatLine,
  formatStartupBanner,
  formatTime,
  isLocalIp,
  levelEnabled,
  painter,
  trimStack,
} from './log-format.js';

const plain = painter(false);
const color = painter(true);
// Bỏ mã màu để so nội dung.
const strip = (s: string) => s.replace(/\x1b\[\d+m/g, '');

describe('định dạng log khi chạy dev', () => {
  it('giờ theo Asia/Ho_Chi_Minh, dạng HH:mm:ss (không ngày, không PID)', () => {
    expect(formatTime(new Date('2026-11-13T17:05:09Z'))).toBe('00:05:09');
    expect(formatLine({ time: new Date('2026-11-13T02:03:04Z'), level: 'log', context: 'Bootstrap', message: 'xong' }, plain)).toBe(
      '09:03:04  LOG    [Bootstrap]  xong',
    );
  });

  it('cột mức thẳng hàng; lỗi đỏ, cảnh báo vàng, thường nhạt; dòng tiếp theo thụt vào', () => {
    const at = new Date('2026-11-13T02:03:04Z');
    const lines = (['error', 'warn', 'log', 'debug'] as const).map((level) => strip(formatLine({ time: at, level, context: 'X', message: 'm' }, color)));
    expect(new Set(lines.map((l) => l.indexOf('[X]'))).size).toBe(1);
    expect(formatLine({ time: at, level: 'error', message: 'hỏng' }, color)).toContain('\x1b[31m\x1b[1mERROR');
    expect(formatLine({ time: at, level: 'warn', message: 'chú ý' }, color)).toContain('\x1b[33m\x1b[1mWARN');
    expect(formatLine({ time: at, level: 'log', message: 'ok' }, color)).toContain('\x1b[90mLOG');
    expect(formatLine({ time: at, level: 'log', message: 'a\nb' }, plain).split('\n')[1]).toMatch(/^ {19}b$/);
  });

  it('mức theo LOG_LEVEL: ERROR luôn in, WARN in khi ≥ warn, LOG/DEBUG theo cấu hình', () => {
    expect(levelEnabled('error', 'error')).toBe(true);
    expect(levelEnabled('fatal', 'error')).toBe(true);
    expect(levelEnabled('warn', 'error')).toBe(false);
    expect(levelEnabled('warn', 'warn')).toBe(true);
    expect(levelEnabled('log', 'warn')).toBe(false);
    expect(levelEnabled('log', 'log')).toBe(true);
    expect(levelEnabled('debug', 'log')).toBe(false);
    expect(levelEnabled('debug', 'debug')).toBe(true);
  });

  it('màu: NO_COLOR luôn tắt, FORCE_COLOR bật (concurrently), còn lại theo TTY', () => {
    expect(colorEnabled({ NO_COLOR: '1' }, true)).toBe(false);
    expect(colorEnabled({ FORCE_COLOR: '1' }, false)).toBe(true);
    expect(colorEnabled({ FORCE_COLOR: '0' }, false)).toBe(false);
    expect(colorEnabled({}, true)).toBe(true);
    expect(colorEnabled({}, undefined)).toBe(false);
    expect(plain('x', 'red')).toBe('x');
  });
});

describe('nhật ký truy cập', () => {
  it('một dòng, cột thẳng hàng; ẩn ip localhost, giữ ip khác; có user', () => {
    const a = formatAccess({ method: 'GET', path: '/api/academic/me', status: 200, ms: 54.4, ip: '::1', user: '15380' }, 1000, plain);
    const b = formatAccess({ method: 'DELETE', path: '/api/posts/12', status: 404, ms: 7, ip: '203.0.113.9' }, 1000, plain);
    expect(a).toBe(`GET    ${'/api/academic/me'.padEnd(42)} 200    54ms user=15380`);
    expect(b).toBe(`DELETE ${'/api/posts/12'.padEnd(42)} 404     7ms ip=203.0.113.9`);
    expect(a.indexOf('200')).toBe(b.indexOf('404'));
    expect(a).not.toContain('ip=');
    for (const ip of ['::1', '127.0.0.1', '::ffff:127.0.0.1', undefined]) expect(isLocalIp(ip)).toBe(true);
    expect(isLocalIp('10.0.0.5')).toBe(false);
  });

  it('mã tô màu theo nhóm: 2xx xanh lá, 4xx vàng, 5xx đỏ', () => {
    const line = (status: number) => formatAccess({ method: 'GET', path: '/api/x', status, ms: 5 }, 1000, color);
    expect(line(200)).toContain('\x1b[32m\x1b[1m200');
    expect(line(401)).toContain('\x1b[33m\x1b[1m401');
    expect(line(500)).toContain('\x1b[31m\x1b[1m500');
  });

  it('request chậm (≥ ngưỡng) có nhãn SLOW và in ở mức WARN', () => {
    expect(formatAccess({ method: 'GET', path: '/api/x', status: 200, ms: 1200 }, 1000, plain)).toMatch(/1200ms SLOW$/);
    expect(formatAccess({ method: 'GET', path: '/api/x', status: 200, ms: 999 }, 1000, plain)).not.toContain('SLOW');
    expect(accessLevel({ status: 200, ms: 1500 }, 'problems', 1000)).toBe('warn');
  });

  it('LOG_ACCESS: all in mọi request; problems chỉ 4xx/5xx/chậm; off không in gì', () => {
    expect(accessLevel({ status: 200, ms: 20 }, 'all', 1000)).toBe('log');
    expect(accessLevel({ status: 304, ms: 20 }, 'problems', 1000)).toBeNull();
    expect(accessLevel({ status: 401, ms: 20 }, 'problems', 1000)).toBe('warn');
    expect(accessLevel({ status: 503, ms: 20 }, 'problems', 1000)).toBe('error');
    expect(accessLevel({ status: 500, ms: 20 }, 'off', 1000)).toBeNull();
  });
});

describe('lỗi dễ tìm, không lộ bí mật', () => {
  const stack = [
    'Error: Hỏng khi đọc https://bucket.r2.dev/a.pdf?X-Amz-Signature=abc',
    '    at ScoresService.save (file:///D:/repo/apps/api/dist-dev/src/features/scores/scores.service.js:120:11)',
    '    at /D:/repo/apps/api/node_modules/@nestjs/core/router/router-execution-context.js:46:28',
    '    at process.processTicksAndRejections (node:internal/process/task_queues:105:5)',
    '    at async ScoresController.save (D:\\repo\\apps\\api\\dist-dev\\src\\features\\scores\\scores.controller.js:30:5)',
  ].join('\n');

  it('cắt stack: bỏ dòng thông điệp và dòng node_modules/Node, đường dẫn tương đối, báo số dòng đã ẩn', () => {
    expect(trimStack(stack, 'D:/repo/apps/api')).toEqual([
      'at ScoresService.save (dist-dev/src/features/scores/scores.service.js:120:11)',
      'at async ScoresController.save (dist-dev/src/features/scores/scores.controller.js:30:5)',
      '… ẩn 2 dòng của thư viện/Node',
    ]);
    expect(trimStack(undefined, '/x')).toEqual([]);
    const many = ['Error: x', ...Array.from({ length: 15 }, (_, i) => `    at f${i} (/app/src/a.js:${i}:1)`)].join('\n');
    expect(trimStack(many, '/app', 10)).toHaveLength(11);
  });

  it('tiêu đề lỗi 5xx có mã + route, thông điệp không còn URL ký sẵn, token, email, chuỗi kết nối', () => {
    const title = formatHttpErrorTitle({
      method: 'POST',
      path: '/api/scores/assessments/3/classes/4',
      status: 500,
      error: new Error(
        'connect postgresql://pvh:matkhau@localhost:5432/pvh failed for a@b.vn token eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc 123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw',
      ),
    });
    expect(title.startsWith('✖ 500 POST /api/scores/assessments/3/classes/4 — ')).toBe(true);
    for (const secret of ['matkhau', 'a@b.vn', 'eyJhbGci', 'AAHdqTcv']) expect(title).not.toContain(secret);
  });

  it('thông điệp lỗi: lấy dòng có nội dung đầu tiên (lỗi Prisma), kèm tên lớp lỗi và mã lỗi hệ thống', () => {
    class PrismaClientKnownRequestError extends Error {
      override name = 'PrismaClientKnownRequestError';
      code = 'ECONNREFUSED';
    }
    expect(describeError(new PrismaClientKnownRequestError('\nInvalid `prisma.post.findMany()` invocation:\n\n\n'))).toBe(
      'PrismaClientKnownRequestError: Invalid `prisma.post.findMany()` invocation: [ECONNREFUSED]',
    );
    expect(describeError('chuỗi lỗi')).toBe('chuỗi lỗi');
    expect(describeError(new Error(''))).toBe('Lỗi không có mô tả');
  });

  it('dòng log nhiều dòng bỏ dòng trống thừa', () => {
    const line = formatLine({ time: new Date(), level: 'error', message: 'A:\n  chi tiết  \n\n\n' }, plain);
    expect(line.split('\n')).toHaveLength(2);
  });

  it('khối khởi động không chứa tài khoản/mật khẩu CSDL', () => {
    expect(describeDatabaseUrl('postgresql://pvh:bimat@db.local:5433/pvh_eduagent?schema=public')).toBe('pvh_eduagent @ db.local:5433');
    const banner = formatStartupBanner(
      {
        seconds: 3.42,
        url: 'http://localhost:4000/api',
        routes: 180,
        env: 'development',
        logLevel: 'log',
        access: 'all',
        slowMs: 1000,
        postgres: { ok: true, detail: describeDatabaseUrl('postgresql://pvh:bimat@localhost:5432/pvh_eduagent') },
        redis: { ok: null, detail: 'tắt (chưa đặt REDIS_URL)' },
        telegram: 'polling',
        storage: 'Cloudflare R2',
        extras: ['email outbox'],
      },
      plain,
    );
    expect(banner).toContain('sẵn sàng sau 3,4 giây');
    expect(banner).toContain('(180 route)');
    expect(banner).toContain('✓ pvh_eduagent @ localhost:5432');
    expect(banner).not.toContain('bimat');
  });
});

describe('DevLogger', () => {
  const make = (level: 'error' | 'warn' | 'log' | 'debug' = 'log') => {
    const out: string[] = [];
    const err: string[] = [];
    const logger = new DevLogger({ level, paint: plain, cwd: '/app', out: (l) => out.push(l), err: (l) => err.push(l) });
    return { logger, out, err };
  };

  it('không in từng module/route lúc khởi động, chỉ đếm số route', () => {
    const { logger, out } = make();
    logger.log('ScoresModule dependencies initialized', 'InstanceLoader');
    logger.log('ScoresController {/api/scores}:', 'RoutesResolver');
    logger.log('Mapped {/api/scores/me, GET} route', 'RouterExplorer');
    logger.log('Mapped {/api/scores/stats, GET} route', 'RouterExplorer');
    logger.log('Nest application successfully started', 'NestApplication');
    expect(out).toEqual([]);
    expect(logger.routes).toBe(2);
  });

  it('lọc theo LOG_LEVEL nhưng lỗi luôn in (ra stderr), kèm stack đã cắt thụt vào', () => {
    const { logger, out, err } = make('warn');
    logger.log('Bot @pvh đang chạy', 'TelegramBotService');
    logger.warn('Redis chậm', 'RedisService');
    logger.error('✖ 500 GET /api/x — hỏng', 'Error: hỏng\n    at f (/app/src/a.js:1:1)\n    at g (/app/node_modules/x/y.js:2:2)', 'Exception');
    expect(out).toHaveLength(1);
    expect(out[0]).toMatch(/WARN   \[RedisService\]  Redis chậm$/);
    expect(err).toHaveLength(1);
    const lines = err[0]!.split('\n');
    expect(lines[0]).toMatch(/ERROR  \[Exception\]  ✖ 500 GET \/api\/x — hỏng$/);
    expect(lines.slice(1).map((l) => l.trim())).toEqual(['at f (src/a.js:1:1)', '… ẩn 1 dòng của thư viện/Node']);
  });

  it('dòng lặp y hệt chỉ in lần đầu, hết cửa sổ thì báo số lần đã ẩn; nhật ký truy cập không bị gộp', () => {
    let now = 0;
    const out: string[] = [];
    const err: string[] = [];
    const logger = new DevLogger({ level: 'log', paint: plain, out: (l) => out.push(l), err: (l) => err.push(l), now: () => now, repeatWindowMs: 60_000 });
    for (let i = 0; i < 5; i++) logger.error('Hàng đợi publish-post: connect ECONNREFUSED 127.0.0.1:6390', 'QueueService');
    logger.log('GET /api/x 200 1ms', 'HTTP');
    logger.log('GET /api/x 200 1ms', 'HTTP');
    expect(err).toHaveLength(1);
    expect(out).toHaveLength(2);
    now = 61_000;
    logger.flushRepeats();
    expect(err[1]).toMatch(/ERROR  \[QueueService\]  ↻ lặp lại 4 lần trong 60 giây: Hàng đợi publish-post/);
    logger.error('Hàng đợi publish-post: connect ECONNREFUSED 127.0.0.1:6390', 'QueueService');
    expect(err).toHaveLength(3); // sau cửa sổ thì in lại
  });

  it('lỗi kết nối AggregateError (message rỗng): lấy thông điệp lỗi con', () => {
    const inner = Object.assign(new Error('connect ECONNREFUSED 127.0.0.1:6390'), { code: 'ECONNREFUSED' });
    expect(describeError(Object.assign(new AggregateError([inner], ''), { code: 'ECONNREFUSED' }))).toBe('connect ECONNREFUSED 127.0.0.1:6390');
  });

  it('lỗi truyền thẳng đối tượng Error: thông điệp được làm sạch', () => {
    const { logger, err } = make();
    logger.error(new Error('Không gọi được https://api.telegram.org/bot123456789:AAHdqTcvCH1vGWJxfSeofSAs0K5PALDsaw/getMe'), 'Telegram');
    expect(err[0]).not.toContain('AAHdqTcv');
    expect(err[0]).toContain('<url>');
  });
});
