import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import { RolloverController } from './rollover.controller.js';
import { RolloverService } from './rollover.service.js';

// Kết thúc năm học và chuyển sang năm mới (bước 35). Không có tool AI Agent hay đường Telegram (bước xếp học sinh dùng
// kết quả cuối năm); export RolloverService chỉ để bộ lập lịch gọi lockGraduates hằng ngày.
@Module({
  imports: [SettingsModule],
  controllers: [RolloverController],
  providers: [RolloverService],
  exports: [RolloverService],
})
export class RolloverModule {}
