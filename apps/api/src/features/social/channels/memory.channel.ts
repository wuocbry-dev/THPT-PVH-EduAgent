import { randomUUID } from 'node:crypto';
import {
  SocialChannelError,
  UNCERTAIN_MESSAGE,
  type PublishInput,
  type PublishResult,
  type SocialChannelDriver,
  type VerifiedPage,
} from './social-channel.js';

// Bước 54 – driver giả cho e2e (SOCIAL_DRIVER=memory): ghi bài vào mảng, không bao giờ gọi Facebook. Mã bắt đầu bằng "invalid"
// → lỗi 190 giả; `failNext` giả lỗi cho lần đăng tới (giới hạn tần suất hoặc hết giờ SAU khi đã gửi). Production từ chối driver này.
export class MemorySocialChannel implements SocialChannelDriver {
  readonly name = 'memory' as const;
  readonly posts: { pageId: string; message: string; photos: number; externalId: string }[] = [];
  readonly removed: string[] = [];
  failNext: 'rate-limit' | 'timeout-after-send' | null = null;

  async verify(pageId: string, token: string): Promise<VerifiedPage> {
    this.assertToken(token);
    return { pageId, name: `Fanpage ${pageId}`, pageToken: `page-${token}` };
  }

  async check(pageId: string, pageToken: string): Promise<{ name: string }> {
    this.assertToken(pageToken.replace(/^page-/, ''));
    return { name: `Fanpage ${pageId}` };
  }

  async publish(input: PublishInput): Promise<PublishResult> {
    this.assertToken(input.token.replace(/^page-/, ''));
    const fail = this.failNext;
    this.failNext = null;
    if (fail === 'rate-limit') throw new SocialChannelError('retry', 'Facebook đang giới hạn tần suất hoặc tạm lỗi, sẽ thử lại', 4);
    const externalId = `${input.pageId}_${randomUUID().slice(0, 8)}`;
    this.posts.push({ pageId: input.pageId, message: input.message, photos: input.photos.length, externalId });
    // Đã gửi (bài đã nằm trong mảng) nhưng "không nhận được phản hồi".
    if (fail === 'timeout-after-send') throw new SocialChannelError('uncertain', UNCERTAIN_MESSAGE);
    return { externalId, url: `https://www.facebook.com/${externalId}` };
  }

  async remove(externalId: string, pageToken: string): Promise<void> {
    this.assertToken(pageToken.replace(/^page-/, ''));
    this.removed.push(externalId);
  }

  reset(): void {
    this.posts.length = 0;
    this.removed.length = 0;
    this.failNext = null;
  }

  private assertToken(token: string): void {
    if (token.startsWith('invalid')) throw new SocialChannelError('auth', 'Mã truy cập Fanpage không hợp lệ, đã hết hạn hoặc thiếu quyền; cần Quản trị kết nối lại (mã lỗi 190)', 190);
  }
}
