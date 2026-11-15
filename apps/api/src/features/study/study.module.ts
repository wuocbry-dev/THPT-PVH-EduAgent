import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module.js';
import { LibraryModule } from '../library/library.module.js';
import { PageContextModule } from '../page-context/page-context.module.js';
import { StudyController } from './study.controller.js';
import { StudyService } from './study.service.js';

// Bước 41 – Trợ lý học tập ("Hỏi bài") của học sinh: chỉ tìm trong tài liệu Thư viện số em được đọc.
@Module({
  imports: [AgentModule, LibraryModule, PageContextModule],
  controllers: [StudyController],
  providers: [StudyService],
})
export class StudyModule {}
