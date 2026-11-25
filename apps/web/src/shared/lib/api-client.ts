import { apiBase } from "@/shared/config/env";
import { PASSWORD_CHANGE_REQUIRED } from "@pvh/shared";
import { clearChatStorage } from "./chat-storage";

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    // Mã máy đọc được do API trả (vd. PASSWORD_CHANGE_REQUIRED, bước 36); xử lý theo mã, không theo câu chữ.
    readonly code?: string,
    // Lỗi kiểm tra dữ liệu theo từng ô (zod fieldErrors), để form chỉ đúng ô sai.
    readonly fields?: Record<string, string[] | undefined>,
  ) {
    super(message);
  }
}

// Gửi request tới API kèm cookie đăng nhập (pvh_access, pvh_refresh).
export function apiFetch(path: string, { headers, ...init }: RequestInit = {}): Promise<Response> {
  return fetch(`${apiBase()}${path}`, {
    ...init,
    credentials: "include",
    // FormData (tải ảnh) để trình duyệt tự đặt Content-Type kèm boundary.
    headers: { ...(init.body instanceof FormData ? {} : { "Content-Type": "application/json" }), ...headers },
  });
}

export async function parseResponse<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null);
    const code = body && typeof body === "object" && typeof (body as { code?: unknown }).code === "string" ? (body as { code: string }).code : undefined;
    const fields = body && typeof body === "object" ? (body as { fieldErrors?: Record<string, string[] | undefined> }).fieldErrors : undefined;
    throw new ApiError(res.status, errorMessage(body) ?? res.statusText, code, fields);
  }
  if (res.status === 204) return undefined as T;
  return res.json() as Promise<T>;
}

// Các đường xác thực tự xử lý 401 (sai mật khẩu, mã kích hoạt…): không refresh, không coi là hết phiên.
const AUTH_ENTRY = ["/auth/login", "/auth/refresh", "/auth/logout", "/auth/activate", "/auth/forgot-password", "/auth/reset-password"];
const isAuthEntry = (path: string) => AUTH_ENTRY.some((p) => path.startsWith(p));
const EXPIRED_MESSAGE = "Phiên đăng nhập đã hết hạn, vui lòng đăng nhập lại";
// Trùng LOGIN_PATH ở features/auth/config (shared không nhập từ feature).
const LOGIN_PATH = "/dang-nhap";
const PORTAL_PREFIXES = ["/admin", "/bgh", "/bien-tap", "/thu-thu", "/giao-vien", "/hoc-sinh"];

// Phiên đã hết hẳn (refresh bị từ chối): từ đó không gửi thêm request nào (trang tự làm mới như Sao lưu, Giám sát không
// gọi API lặp lại 401 mãi làm đầy log máy chủ). Đăng nhập/kích hoạt thành công thì bỏ cờ.
let sessionExpired = false;

export function isSessionExpired(): boolean {
  return sessionExpired;
}

// Đang ở trong cổng thì tải lại toàn trang tới /dang-nhap (bỏ hết dữ liệu và trang ẩn của phiên cũ, như đăng xuất);
// trang công khai chỉ dừng gọi API, không đẩy người xem ra trang đăng nhập.
function expireSession(): void {
  if (sessionExpired) return;
  sessionExpired = true;
  // Bước 42: phiên hết thì xoá lịch sử chatbot của tab này (máy tính dùng chung ở trường).
  clearChatStorage();
  const { pathname, search } = window.location;
  if (!PORTAL_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return;
  const url = new URL(LOGIN_PATH, window.location.origin);
  url.searchParams.set("next", pathname + search);
  url.searchParams.set("het-han", "1");
  window.location.replace(url);
}

// Gọi API từ trình duyệt. Access token hết hạn (401) thì refresh một lần rồi thử lại. Refresh bị từ chối (401) nghĩa là
// phiên đã hết: dừng mọi request và đưa về trang đăng nhập. Lỗi mạng/máy chủ khi refresh thì chỉ báo lỗi, không đăng xuất.
export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await send(path, init);
  try {
    return await parseResponse<T>(res);
  } catch (err) {
    if (typeof window !== "undefined" && err instanceof ApiError && err.status === 403 && err.code === PASSWORD_CHANGE_REQUIRED) toPasswordChange();
    throw err;
  }
}

// Bước 42: gọi API trả luồng (SSE) – cùng xử lý 401/hết phiên/buộc đổi mật khẩu như api(); lỗi (403, 423, 429…) ném ApiError
// trước khi đọc luồng, thành công thì trả Response để người gọi đọc `body` từng phần.
export async function apiStream(path: string, init?: RequestInit): Promise<Response> {
  const res = await send(path, init);
  if (res.ok) return res;
  try {
    return await parseResponse<Response>(res);
  } catch (err) {
    if (err instanceof ApiError && err.status === 403 && err.code === PASSWORD_CHANGE_REQUIRED) toPasswordChange();
    throw err;
  }
}

async function send(path: string, init?: RequestInit): Promise<Response> {
  const browser = typeof window !== "undefined";
  const entry = isAuthEntry(path);
  if (browser && sessionExpired && !entry) throw new ApiError(401, EXPIRED_MESSAGE);
  let res = await apiFetch(path, init);
  if (res.status === 401 && browser && !entry) {
    const refreshed = await refreshSession();
    if (refreshed === "expired") {
      expireSession();
      throw new ApiError(401, EXPIRED_MESSAGE);
    }
    if (refreshed === "error") throw new ApiError(503, "Không kết nối được máy chủ, vui lòng thử lại");
    res = await apiFetch(path, init);
    if (res.status === 401) {
      expireSession();
      throw new ApiError(401, EXPIRED_MESSAGE);
    }
  }
  if (browser && entry && res.ok && (path.startsWith("/auth/login") || path.startsWith("/auth/activate"))) sessionExpired = false;
  return res;
}

// Bước 36: quản trị vừa đặt mật khẩu hộ → API trả 403 PASSWORD_CHANGE_REQUIRED; đang ở trong cổng thì chuyển tới trang đổi
// mật khẩu của cổng (403 thường vẫn hiện lỗi như cũ).
function toPasswordChange(): void {
  const { pathname } = window.location;
  const portal = PORTAL_PREFIXES.find((p) => pathname === p || pathname.startsWith(`${p}/`));
  if (!portal || pathname === `${portal}/doi-mat-khau`) return;
  window.location.replace(`${portal}/doi-mat-khau`);
}

// Gộp các lần refresh đồng thời: refresh token chỉ dùng được một lần.
let refreshing: Promise<"ok" | "expired" | "error"> | null = null;

function refreshSession(): Promise<"ok" | "expired" | "error"> {
  refreshing ??= apiFetch("/auth/refresh", { method: "POST" })
    .then((res) => (res.ok ? "ok" : res.status === 401 ? "expired" : "error") as "ok" | "expired" | "error")
    .catch(() => "error" as const)
    .finally(() => {
      refreshing = null;
    });
  return refreshing;
}

// NestJS trả `message` (chuỗi hoặc mảng); lỗi zod trả `{ formErrors, fieldErrors }`.
function errorMessage(body: unknown): string | undefined {
  if (!body || typeof body !== "object") return undefined;
  const { message, formErrors, fieldErrors } = body as {
    message?: string | string[];
    formErrors?: string[];
    fieldErrors?: Record<string, string[] | undefined>;
  };
  if (typeof message === "string") return message;
  if (Array.isArray(message)) return message.join(", ");
  const first = [...(formErrors ?? []), ...Object.values(fieldErrors ?? {}).flat()][0];
  return first ?? undefined;
}
