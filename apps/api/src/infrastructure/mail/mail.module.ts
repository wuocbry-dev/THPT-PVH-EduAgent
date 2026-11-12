import { Global, Module } from '@nestjs/common';
import { MailService } from './mail.service.js';

// Bước 32: gửi email (đặt lại mật khẩu). Driver chọn bằng MAIL_DRIVER (smtp | outbox | memory).
@Global()
@Module({
  providers: [MailService],
  exports: [MailService],
})
export class MailModule {}
