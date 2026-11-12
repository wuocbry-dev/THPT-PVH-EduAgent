import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createTransport, type Transporter } from 'nodemailer';
import type { Env } from '../../config/env.validation.js';

export interface MailMessage {
  to: string;
  subject: string;
  text: string; // văn bản thuần (luôn có)
  html: string; // HTML đơn giản, mọi giá trị người dùng nhập đã escape
}

// Gửi email (bước 32). Chọn driver bằng MAIL_DRIVER:
// - smtp:   nodemailer qua MAIL_HOST/PORT/USER/PASSWORD/SECURE, người gửi MAIL_FROM (production bắt buộc);
// - outbox: dev, ghi mỗi email thành một tệp .txt trong MAIL_OUTBOX_DIR (gitignore) để mở xem link khi thử;
// - memory: e2e, giữ trong `sent` để test đọc, không gửi đi đâu.
// Không bao giờ ghi nội dung email (có link chứa token) ra log console; log chỉ có người nhận và tiêu đề.
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  readonly driver: 'smtp' | 'outbox' | 'memory';
  readonly sent: MailMessage[] = [];
  private readonly from: string;
  private readonly outboxDir: string;
  private transporter: Transporter | null = null;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.driver = config.get('MAIL_DRIVER', { infer: true });
    this.from = config.get('MAIL_FROM', { infer: true }) ?? 'PVH-EduAgent <no-reply@localhost>';
    this.outboxDir = resolve(process.cwd(), config.get('MAIL_OUTBOX_DIR', { infer: true }));
  }

  async send(message: MailMessage): Promise<void> {
    if (this.driver === 'memory') {
      this.sent.push(message);
      return;
    }
    if (this.driver === 'outbox') {
      await mkdir(this.outboxDir, { recursive: true });
      const name = `${new Date().toISOString().replace(/[:.]/g, '-')}-${message.to.replace(/[^a-z0-9@._-]/gi, '_')}.txt`;
      const body = [`Đến: ${message.to}`, `Từ: ${this.from}`, `Tiêu đề: ${message.subject}`, '', message.text].join('\n');
      await writeFile(resolve(this.outboxDir, name), body, 'utf8');
      this.logger.log(`Đã ghi email "${message.subject}" vào ${this.outboxDir} (driver outbox, không gửi thật)`);
      return;
    }
    await this.smtp().sendMail({ from: this.from, to: message.to, subject: message.subject, text: message.text, html: message.html });
  }

  private smtp(): Transporter {
    if (!this.transporter) {
      const user = this.config.get('MAIL_USER', { infer: true });
      this.transporter = createTransport({
        host: this.config.get('MAIL_HOST', { infer: true }),
        port: this.config.get('MAIL_PORT', { infer: true }),
        secure: this.config.get('MAIL_SECURE', { infer: true }),
        auth: user ? { user, pass: this.config.get('MAIL_PASSWORD', { infer: true }) } : undefined,
      });
    }
    return this.transporter;
  }
}
