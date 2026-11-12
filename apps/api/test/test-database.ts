// CSDL của e2e: chỉ chấp nhận CSDL riêng có tên kết thúc bằng _test, khác hẳn CSDL dev (DATABASE_URL).
// Hàm thuần để dùng ở vitest.config.e2e.ts (chặn chạy nhầm) và kiểm tra bằng unit test.

export function databaseName(url: string): string | null {
  try {
    const name = decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
    return name || null;
  } catch {
    return null;
  }
}

// Cùng máy chủ + cùng tên CSDL thì coi là một CSDL (bỏ qua mật khẩu, tham số query).
function sameDatabase(a: string, b: string): boolean {
  try {
    const x = new URL(a);
    const y = new URL(b);
    const port = (u: URL) => u.port || '5432';
    return x.hostname === y.hostname && port(x) === port(y) && databaseName(a) === databaseName(b);
  } catch {
    return a === b;
  }
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1']);

// Chốt chặn trước khi global-setup DROP/CREATE CSDL test. Thiếu một điều kiện là trả lý do (tiếng Việt), không xoá gì:
// tên kết thúc bằng _test; khác CSDL dev (host, cổng, tên); máy chủ là localhost/127.0.0.1; có cờ E2E_ALLOW_DB_RESET=1
// (chỉ vitest.config.e2e.ts đặt, nên chạy global-setup ngoài e2e cũng không xoá được).
export function dbResetProblem(testUrl: string | undefined, devUrl: string | undefined, allowFlag: string | undefined): string | null {
  const base = e2eDatabaseProblem(testUrl, devUrl);
  if (base) return base;
  if (!devUrl?.trim()) return 'thiếu DATABASE_URL (CSDL dev) để so sánh, không chắc CSDL test khác CSDL dev.';
  const host = new URL(testUrl!).hostname;
  if (!LOCAL_HOSTS.has(host)) return `chỉ xoá và dựng lại CSDL test trên máy này (localhost hoặc 127.0.0.1), đang là "${host}".`;
  if (allowFlag !== '1') return 'thiếu cờ E2E_ALLOW_DB_RESET=1 (chỉ vitest.config.e2e.ts đặt khi chạy pnpm test:e2e).';
  return null;
}

export function e2eDatabaseProblem(testUrl: string | undefined, devUrl: string | undefined): string | null {
  if (!testUrl?.trim()) {
    return 'thiếu DATABASE_URL_TEST trong apps/api/.env (vd. postgresql://pvh:pvh@localhost:5432/pvh_eduagent_test). Xem docs/02-huong-dan-postgresql.md.';
  }
  if (!/^postgres(ql)?:\/\//.test(testUrl)) return 'DATABASE_URL_TEST phải có dạng postgresql://user:pass@host:5432/ten_test.';
  const name = databaseName(testUrl);
  if (!name) return 'DATABASE_URL_TEST thiếu tên CSDL.';
  if (devUrl && sameDatabase(testUrl, devUrl)) {
    return 'DATABASE_URL_TEST trùng DATABASE_URL: e2e xoá và dựng lại CSDL nên không bao giờ được chạy trên CSDL dev.';
  }
  if (!name.endsWith('_test')) return `tên CSDL test phải kết thúc bằng _test (đang là "${name}").`;
  return null;
}
