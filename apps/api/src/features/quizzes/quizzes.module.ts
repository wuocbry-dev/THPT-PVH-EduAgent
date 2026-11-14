import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module.js';
import { LibraryModule } from '../library/library.module.js';
import { MediaModule } from '../media/media.module.js';
import { QuizAttemptsService } from './quiz-attempts.service.js';
import { QuizDraftService } from './quiz-draft.service.js';
import { QuizImportService } from './quiz-import.service.js';
import { QuizzesController } from './quizzes.controller.js';
import { QuizzesService } from './quizzes.service.js';

// Trắc nghiệm ôn tập (bước 22). Không có tool AI Agent; bước 41: giáo viên nhờ AI soạn NHÁP câu hỏi trên trang soạn
// (QuizDraftService, gọi AgentService không tool). Không phụ thuộc module điểm.
@Module({
  imports: [MediaModule, AgentModule, LibraryModule],
  controllers: [QuizzesController],
  providers: [QuizzesService, QuizAttemptsService, QuizImportService, QuizDraftService],
  // Bước 37: bộ lập lịch gọi QuizzesService.notifyDue (báo học sinh khi bài tới giờ mở).
  exports: [QuizzesService],
})
export class QuizzesModule {}
