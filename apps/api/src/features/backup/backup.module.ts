import { Module } from '@nestjs/common';
import { MonitoringModule } from '../monitoring/monitoring.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { BackupController } from './backup.controller.js';
import { BackupService } from './backup.service.js';

// Bước 32 – sao lưu CSDL hằng đêm (job ở hàng đợi monitoring do SchedulerService đăng ký), trang /admin/sao-luu.
@Module({
  imports: [SettingsModule, MonitoringModule],
  controllers: [BackupController],
  providers: [BackupService],
  exports: [BackupService],
})
export class BackupModule {}
