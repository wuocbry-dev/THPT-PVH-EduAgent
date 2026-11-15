import { Module } from '@nestjs/common';
import { AcademicModule } from '../academic/academic.module.js';
import { AnnouncementsModule } from '../announcements/announcements.module.js';
import { LibraryModule } from '../library/library.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { PageContextAgentTools } from './page-context.agent-tools.js';
import { PageContextService } from './page-context.service.js';

// Bước 42 – ngữ cảnh trang của chatbot: đọc trang người dùng đang xem qua đúng service đọc (kiểm quyền).
@Module({
  imports: [PostsModule, TasksModule, AnnouncementsModule, AcademicModule, LibraryModule],
  providers: [PageContextService, PageContextAgentTools],
  exports: [PageContextService, PageContextAgentTools],
})
export class PageContextModule {}
