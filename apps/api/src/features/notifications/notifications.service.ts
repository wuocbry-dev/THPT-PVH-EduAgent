import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import type { EmailCategory } from '@pvh/shared';
import { PrismaService } from '../../infrastructure/database/prisma.service.js';
import { EmailDispatchService } from './email-dispatch.service.js';

export type NotifyChannel = 'web' | 'telegram';

export interface NotificationInput {
  userId: string | bigint;
  title: string;
  body: string;
}

// Bước 43: loại tin (danh sách đóng EMAIL_CATEGORIES) → có thể gửi thêm email theo luật pickChannels; không truyền thì giữ
// hành vi cũ (không email). `ref` + `mark` chống gửi email trùng; `linkPath`: trang trên cổng của nút "Xem trên cổng".
export interface NotifyOptions {
  category: EmailCategory;
  important?: boolean;
  ref: { type: string; id: bigint | string };
  mark?: string;
  linkPath?: string | null;
  expiresAt?: Date | null;
  // Giờ yên lặng không dời email quá lúc này (nhắc sự kiện: giờ bắt đầu − 2 giờ).
  latest?: Date | null;
  // Bản tin sáng/tuần: người nhận đã chọn kênh email ở cài đặt riêng.
  chosenEmail?: boolean;
  // Bước 45: chỉ ghi loại tin (để hộp thông báo dựng liên kết "Mở trang"), KHÔNG xếp email.
  webOnly?: boolean;
}

// Mốc chống trùng email theo nội dung (cùng người, cùng nguồn, cùng chữ → một thư); 16 ký tự hex, không đọc ngược được.
export function contentMark(...parts: string[]): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 16);
}

// Ngày theo giờ Việt Nam (yyyy-MM-dd) làm mốc cho tin "mỗi ngày tối đa một lần".
export function vnDayMark(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Ho_Chi_Minh', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}

// Hộp thông báo (bảng notifications). Bộ lập lịch và quy trình bài viết ghi vào đây với sent_at = null;
// bot Telegram (features/telegram) đăng ký `onCreated` để gửi ngay cho người đã liên kết rồi đặt sent_at.
@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);
  private readonly listeners: (() => Promise<unknown>)[] = [];

  constructor(
    private readonly prisma: PrismaService,
    private readonly email: EmailDispatchService,
  ) {}

  // Gọi sau mỗi lần có thông báo mới; lỗi của listener không ảnh hưởng thao tác đã ghi.
  onCreated(listener: () => Promise<unknown>): void {
    this.listeners.push(listener);
  }

  async notify(entries: NotificationInput[], channel: NotifyChannel = 'telegram', options?: NotifyOptions): Promise<void> {
    if (entries.length === 0) return;
    await this.prisma.notification.createMany({
      data: entries.map((e) => ({
        userId: BigInt(e.userId),
        channel,
        title: e.title.slice(0, 200),
        body: e.body,
        category: options?.category ?? null,
        refType: options?.ref.type ?? null,
        refId: options ? BigInt(options.ref.id) : null,
      })),
    });
    if (options && !options.webOnly) {
      await this.email.queueEmails(
        entries.map((e) => ({ userId: e.userId, title: e.title, body: e.body, ...options })),
      );
    }
    for (const listener of this.listeners) {
      listener().catch((err) =>
        this.logger.error(`Không gửi được thông báo: ${String(err)}`),
      );
    }
  }

  // Chỉ tạo nếu người dùng chưa có thông báo cùng tiêu đề (dùng cho báo cáo ngày: chạy lại không gửi trùng).
  async notifyOnce(entry: NotificationInput, channel: NotifyChannel = 'telegram'): Promise<boolean> {
    const exists = await this.prisma.notification.findFirst({
      where: { userId: BigInt(entry.userId), channel, title: entry.title.slice(0, 200) },
      select: { id: true },
    });
    if (exists) return false;
    await this.notify([entry], channel);
    return true;
  }
}
