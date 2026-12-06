import { Module } from '@nestjs/common';
import { AgentActionsModule } from '../agent-actions/agent-actions.module.js';
import { AgentPlansModule } from '../agent-plans/agent-plans.module.js';
import { AnnouncementsModule } from '../announcements/announcements.module.js';
import { DocumentsModule } from '../documents/documents.module.js';
import { LibraryModule } from '../library/library.module.js';
import { PageContextModule } from '../page-context/page-context.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { SystemModule } from '../system/system.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TimetableModule } from '../timetable/timetable.module.js';
import { RoutinesModule } from '../routines/routines.module.js';
import { SocialModule } from '../social/social.module.js';
import { TOOL_PROVIDERS } from './agent-tool-providers.js';
import { AGENT_TOOL_PROVIDERS, type AgentToolProvider } from './agent-tool.js';
import { AgentFeedbackService } from './agent-feedback.service.js';
import { AgentGuardService } from './agent-guard.service.js';
import { AssistantStreamService } from './assistant-stream.service.js';
import { AgentController } from './agent.controller.js';
import { AgentService } from './agent.service.js';

// Thêm tool cho feature mới: import module của feature ở đây và thêm provider vào TOOL_PROVIDERS (agent-tool-providers.ts).
const toolProviders = TOOL_PROVIDERS;

@Module({
  imports: [
    PostsModule,
    TasksModule,
    SystemModule,
    AgentActionsModule,
    TimetableModule,
    LibraryModule,
    SettingsModule,
    RoutinesModule,
    AgentPlansModule,
    AnnouncementsModule,
    DocumentsModule,
    PageContextModule,
    SocialModule,
  ],
  controllers: [AgentController],
  providers: [
    AgentService,
    // Bước 27: công tắc khẩn cấp, hạn mức, đếm lạm dụng (trung tâm giám sát nghe sự kiện để báo ADMIN).
    AgentGuardService,
    // Bước 42: trả lời theo luồng (SSE) và đánh giá 👍/👎.
    AssistantStreamService,
    AgentFeedbackService,
    {
      provide: AGENT_TOOL_PROVIDERS,
      useFactory: (...providers: AgentToolProvider[]) => providers,
      inject: toolProviders,
    },
  ],
  exports: [AgentService, AgentGuardService, AssistantStreamService, DocumentsModule],
})
export class AgentModule {}
