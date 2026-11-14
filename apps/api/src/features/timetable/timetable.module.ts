import { Module } from '@nestjs/common';
import { SettingsModule } from '../settings/settings.module.js';
import { TimetableAgentTools } from './timetable.agent-tools.js';
import { TimetableController } from './timetable.controller.js';
import { TimetableService } from './timetable.service.js';
import { TimetableViewService } from './timetable-view.service.js';
import { TimetableSubstitutionsService } from './timetable-substitutions.service.js';
import { TimetableSuggestService } from './timetable-suggest.service.js';

@Module({
  imports: [SettingsModule],
  controllers: [TimetableController],
  // Bước 40: gợi ý xếp lịch (hàng đợi `timetable`, worker_threads) và dạy thay theo ngày.
  providers: [TimetableService, TimetableViewService, TimetableAgentTools, TimetableSubstitutionsService, TimetableSuggestService],
  exports: [TimetableService, TimetableViewService, TimetableAgentTools, TimetableSubstitutionsService, TimetableSuggestService],
})
export class TimetableModule {}
