import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import { ScoreAdjustmentsService } from './score-adjustments.service.js';
import { ScoreBriefSource } from './score-brief-source.js';
import { ScoreCalendarService } from './score-calendar.service.js';
import { ScoreChangeNotifier } from './score-change-notifier.service.js';
import { ScoreViewsController } from './score-views.controller.js';
import { ScoreViewsService } from './score-views.service.js';
import { ScoresController } from './scores.controller.js';
import { ScoresImportService } from './scores-import.service.js';
import { ScoresService } from './scores.service.js';

// Không có tool AI Agent và không có đường Telegram nào cho điểm. Export cho TermResultsModule (tổng kết, bước 34) và
// SchedulerModule (báo điểm đã công bố bị sửa, bước 37).
// Thông báo về điểm (công bố, điều chỉnh) chỉ ghi kênh `web` của bảng notifications, không bao giờ gửi qua Telegram.
// Bước 38: ScoreBriefSource cho bản tin sáng chỉ tên đợt + hạn nhập và số đề nghị điều chỉnh; trên Telegram chỉ ghi số lượng.
@Module({
  imports: [SettingsModule],
  controllers: [ScoresController, ScoreViewsController],
  providers: [ScoresService, ScoresImportService, ScoreCalendarService, ScoreViewsService, ScoreAdjustmentsService, ScoreChangeNotifier, ScoreBriefSource],
  // ScoreChangeNotifier: bộ lập lịch gọi flushDue mỗi phút (bước 37).
  exports: [ScoresService, ScoreCalendarService, ScoreViewsService, ScoreAdjustmentsService, ScoreChangeNotifier],
})
export class ScoresModule {}
