// Bước 54 – giao diện chung của một kênh đăng (Facebook Graph API hôm nay; Zalo OA API ở bước sau chỉ cần thêm driver).
// Driver KHÔNG BAO GIỜ đưa mã truy cập vào URL, thông điệp lỗi hay log; lỗi trả về đã được phân loại để hàng đợi quyết định.

export const SOCIAL_CHANNEL = Symbol('SOCIAL_CHANNEL');

export interface VerifiedPage {
  pageId: string;
  name: string;
  pageToken: string; // mã của TRANG (đổi từ mã người dùng hệ thống), sẽ được mã hoá trước khi lưu
}

export interface PublishInput {
  pageId: string;
  token: string;
  message: string;
  photos: { bytes: Buffer; mime: string }[]; // ảnh thẻ + tối đa 3 ảnh thật
}

export interface PublishResult {
  externalId: string;
  url: string;
}

// Nhóm lỗi:
//   auth      – mã không hợp lệ/hết hạn/thiếu quyền trang → FAILED + cần kết nối lại + cảnh báo;
//   retry     – giới hạn tần suất của Facebook, hoặc lỗi kết nối TRƯỚC khi gửi xong → thử lại (tối đa 3 lần);
//   uncertain – hết giờ chờ SAU khi đã gửi, hay lỗi không rõ → FAILED, KHÔNG tự thử lại (tránh đăng đôi);
//   invalid   – dữ liệu bị từ chối (ảnh, chữ) → FAILED, không thử lại.
export type SocialErrorKind = 'auth' | 'retry' | 'uncertain' | 'invalid';

export class SocialChannelError extends Error {
  constructor(
    readonly kind: SocialErrorKind,
    message: string,
    readonly code: number | null = null,
  ) {
    super(message);
  }
}

export interface SocialChannelDriver {
  readonly name: 'live' | 'memory';
  // Kiểm mã người dùng hệ thống + Page ID; trả mã của trang. Sai → SocialChannelError('auth' | 'invalid').
  verify(pageId: string, token: string): Promise<VerifiedPage>;
  // Kiểm lại mã của trang đã lưu (job hằng ngày, nút "Kiểm tra lại").
  check(pageId: string, pageToken: string): Promise<{ name: string }>;
  publish(input: PublishInput): Promise<PublishResult>;
  remove(externalId: string, pageToken: string): Promise<void>;
}

// Mã lỗi Graph API: 190 (mã hết hạn/không hợp lệ), 102 (phiên), 10 và 200–299 (thiếu quyền) → auth; 4, 17, 32, 613
// (giới hạn tần suất) và lỗi tạm thời (`is_transient`, mã 1, 2) → retry; còn lại → invalid.
export function classifyGraphError(error: { code?: number; error_subcode?: number; is_transient?: boolean } | null | undefined, httpStatus: number): SocialErrorKind {
  const code = error?.code;
  if (code === 190 || code === 102 || code === 10 || (code !== undefined && code >= 200 && code <= 299) || httpStatus === 401) return 'auth';
  if (code === 4 || code === 17 || code === 32 || code === 613 || httpStatus === 429) return 'retry';
  if (error?.is_transient || code === 1 || code === 2 || httpStatus >= 500) return 'retry';
  return 'invalid';
}

// Lỗi mạng: trước khi gửi xong yêu cầu (chưa có phản hồi, kết nối bị từ chối) thì an toàn để thử lại; đã gửi mà hết giờ chờ thì
// không chắc Facebook đã nhận hay chưa.
export function classifyNetworkError(err: unknown, sent: boolean): SocialErrorKind {
  if (sent) return 'uncertain';
  const code = (err as { cause?: { code?: string }; code?: string } | null)?.cause?.code ?? (err as { code?: string } | null)?.code;
  return code && ['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ECONNRESET', 'UND_ERR_CONNECT_TIMEOUT'].includes(code) ? 'retry' : 'uncertain';
}

export const UNCERTAIN_MESSAGE = 'Không chắc bài đã lên Fanpage, hãy kiểm tra trước khi đăng lại';
