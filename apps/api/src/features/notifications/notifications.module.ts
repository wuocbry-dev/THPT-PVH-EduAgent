import { Global, Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import { EmailDispatchService } from './email-dispatch.service.js';
import { ImportantQuotaService } from './important-quota.service.js';
import { NotificationsService } from './notifications.service.js';

@Global()
@Module({
  imports: [SettingsModule],
  providers: [NotificationsService, EmailDispatchService, ImportantQuotaService],
  exports: [NotificationsService, EmailDispatchService, ImportantQuotaService],
})
export class NotificationsModule {}
