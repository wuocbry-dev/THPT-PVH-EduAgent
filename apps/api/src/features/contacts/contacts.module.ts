import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import { ContactsController } from './contacts.controller.js';
import { ContactsService } from './contacts.service.js';

// Bước 37: trả lời qua MailService (toàn cục), tên trường lấy từ cấu hình (SettingsModule).
@Module({
  imports: [SettingsModule],
  controllers: [ContactsController],
  providers: [ContactsService],
})
export class ContactsModule {}
