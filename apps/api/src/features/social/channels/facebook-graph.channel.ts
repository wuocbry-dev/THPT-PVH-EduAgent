import {
  classifyGraphError,
  classifyNetworkError,
  SocialChannelError,
  UNCERTAIN_MESSAGE,
  type PublishInput,
  type PublishResult,
  type SocialChannelDriver,
  type VerifiedPage,
} from './social-channel.js';

// Bước 54 – đăng lên Fanpage qua Graph API. MỘT hằng số phiên bản (theo trang "Graph API – Versions" lúc viết: v26.0, phát hành
// 29/07/2026; v27.0 chưa có trên trang này). Mã truy cập luôn ở header Authorization, KHÔNG BAO GIỜ trong URL (URL hay bị ghi log).
// Mỗi yêu cầu hạn 30 giây. Ảnh tải lên dạng tệp, chưa đăng (`published=false`), rồi tạo bài `/feed` với `attached_media`.
export const GRAPH_API_VERSION = 'v26.0';
const GRAPH = `https://graph.facebook.com/${GRAPH_API_VERSION}`;
const TIMEOUT_MS = 30_000;

interface GraphError {
  message?: string;
  code?: number;
  error_subcode?: number;
  is_transient?: boolean;
}

const MESSAGES: Record<'auth' | 'retry' | 'invalid', string> = {
  auth: 'Mã truy cập Fanpage không hợp lệ, đã hết hạn hoặc thiếu quyền; cần Quản trị kết nối lại',
  retry: 'Facebook đang giới hạn tần suất hoặc tạm lỗi, sẽ thử lại',
  invalid: 'Facebook từ chối nội dung hoặc ảnh của bài',
};

export class FacebookGraphChannel implements SocialChannelDriver {
  readonly name = 'live' as const;

  async verify(pageId: string, token: string): Promise<VerifiedPage> {
    let page: { id?: string; name?: string; access_token?: string };
    try {
      page = await this.call<{ id?: string; name?: string; access_token?: string }>('GET', `/${encodeURIComponent(pageId)}?fields=id,name,access_token`, token);
    } catch (err) {
      if (err instanceof SocialChannelError && err.kind !== 'retry') throw new SocialChannelError('auth', 'Mã không hợp lệ hoặc chưa được giao Fanpage này', err.code);
      throw err;
    }
    if (!page.id || !page.access_token) throw new SocialChannelError('auth', 'Mã không hợp lệ hoặc chưa được giao Fanpage này');
    return { pageId: page.id, name: page.name ?? page.id, pageToken: page.access_token };
  }

  async check(pageId: string, pageToken: string): Promise<{ name: string }> {
    const page = await this.call<{ id?: string; name?: string }>('GET', `/${encodeURIComponent(pageId)}?fields=id,name`, pageToken);
    return { name: page.name ?? pageId };
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    const media: string[] = [];
    for (const photo of input.photos) {
      const form = new FormData();
      form.set('published', 'false');
      form.set('source', new Blob([new Uint8Array(photo.bytes)], { type: photo.mime }), 'image.jpg');
      // Ảnh chưa đăng: lỗi ở bước này chưa tạo bài nào nên thử lại an toàn.
      const res = await this.call<{ id?: string }>('POST', `/${encodeURIComponent(input.pageId)}/photos`, input.token, form, 'safe');
      if (!res.id) throw new SocialChannelError('invalid', MESSAGES.invalid);
      media.push(res.id);
    }
    const form = new URLSearchParams();
    form.set('message', input.message);
    media.forEach((id, i) => form.set(`attached_media[${i}]`, JSON.stringify({ media_fbid: id })));
    const post = await this.call<{ id?: string }>('POST', `/${encodeURIComponent(input.pageId)}/feed`, input.token, form, 'post');
    if (!post.id) throw new SocialChannelError('uncertain', UNCERTAIN_MESSAGE);
    return { externalId: post.id, url: `https://www.facebook.com/${post.id}` };
  }

  async remove(externalId: string, pageToken: string): Promise<void> {
    await this.call('DELETE', `/${encodeURIComponent(externalId)}`, pageToken);
  }

  // `stage = 'post'`: yêu cầu tạo bài – lỗi mạng sau khi đã gửi thì không chắc bài đã lên (không thử lại).
  private async call<T>(method: string, path: string, token: string, body?: FormData | URLSearchParams, stage: 'safe' | 'post' = 'safe'): Promise<T> {
    let res: Response;
    try {
      res = await fetch(`${GRAPH}${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}` },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (err) {
      const kind = stage === 'post' ? classifyNetworkError(err, false) : 'retry';
      throw new SocialChannelError(kind, kind === 'retry' ? 'Không kết nối được Facebook, sẽ thử lại' : UNCERTAIN_MESSAGE);
    }
    let json: { error?: GraphError } & Record<string, unknown>;
    try {
      json = (await res.json()) as typeof json;
    } catch {
      if (stage === 'post' && res.ok) throw new SocialChannelError('uncertain', UNCERTAIN_MESSAGE);
      json = {};
    }
    if (!res.ok || json.error) {
      const kind = classifyGraphError(json.error, res.status);
      // Thông điệp của Facebook có thể nhắc tới mã: không đưa ra ngoài, chỉ dùng câu tiếng Việt cố định + mã lỗi.
      throw new SocialChannelError(kind, `${MESSAGES[kind === 'uncertain' ? 'invalid' : kind]}${json.error?.code ? ` (mã lỗi ${json.error.code})` : ''}`, json.error?.code ?? null);
    }
    return json as T;
  }
}
