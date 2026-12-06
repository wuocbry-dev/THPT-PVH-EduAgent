import { Module } from '@nestjs/common';
import { ScoresModule } from '../scores/scores.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { ReportCardsController } from './report-cards.controller.js';
import { ReportCardsService } from './report-cards.service.js';

// Phiếu liên lạc (bước 53). Như điểm: không tool AI Agent, không đường Telegram/email, không export gì; thông báo chỉ kênh
// `web` và không kèm điểm (security.e2e-spec.ts cấm agent/telegram/email import thư mục này).
@Module({
  imports: [ScoresModule, SettingsModule],
  controllers: [ReportCardsController],
  providers: [ReportCardsService],
})
export class ReportCardsModule {}
