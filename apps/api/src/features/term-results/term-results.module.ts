import { Module } from '@nestjs/common';
import { ScoresModule } from '../scores/scores.module.js';
import { ConductService } from './conduct.service.js';
import { TermResultsController } from './term-results.controller.js';
import { TermResultsService } from './term-results.service.js';

// Rèn luyện và tổng kết (bước 34). Như điểm: không có tool AI Agent, không có đường Telegram, không export gì;
// thông báo (công bố tổng kết, BGH mở lại rèn luyện) chỉ ghi kênh `web` và không kèm kết quả.
@Module({
  imports: [ScoresModule],
  controllers: [TermResultsController],
  providers: [TermResultsService, ConductService],
})
export class TermResultsModule {}
