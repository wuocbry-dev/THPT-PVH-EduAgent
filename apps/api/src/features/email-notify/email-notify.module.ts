import { Module } from '@nestjs/common';
import { MonitoringModule } from '../monitoring/monitoring.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { EmailAddressService } from './email-address.service.js';
import { EmailNotifyController } from './email-notify.controller.js';
import { EmailPreferencesService } from './email-preferences.service.js';
import { EmailSenderService } from './email-sender.service.js';
import { EventRemindersService } from './event-reminders.service.js';

// Bước 43 – thông báo qua email: địa chỉ + xác minh, cài đặt nhận tin, huỷ nhận một chạm, hàng đợi gửi `mail`, nhắc sự kiện.
// Hàng đợi email (email_deliveries) được tạo bởi EmailDispatchService (features/notifications, toàn cục).
@Module({
  imports: [MonitoringModule, SettingsModule],
  controllers: [EmailNotifyController],
  providers: [EmailSenderService, EmailAddressService, EmailPreferencesService, EventRemindersService],
  exports: [EmailSenderService, EventRemindersService],
})
export class EmailNotifyModule {}
