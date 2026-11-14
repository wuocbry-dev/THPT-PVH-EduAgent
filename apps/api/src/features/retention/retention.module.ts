import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import { RetentionService } from './retention.service.js';

// Bước 37: dọn dữ liệu cũ theo cấu hình retention.* (job hằng đêm ở hàng đợi monitoring). Không có endpoint, không có tool AI.
@Module({
  imports: [SettingsModule],
  providers: [RetentionService],
  exports: [RetentionService],
})
export class RetentionModule {}
