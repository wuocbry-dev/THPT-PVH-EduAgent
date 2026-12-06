import { Module } from '@nestjs/common';
import { AgentActionsModule } from '../agent-actions/agent-actions.module.js';
import { AnnouncementsModule } from '../announcements/announcements.module.js';
import { EventsModule } from '../events/events.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { SocialModule } from '../social/social.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TimetableModule } from '../timetable/timetable.module.js';
import { AgentPlansAgentTools } from './agent-plans.agent-tools.js';
import { AgentPlansService } from './agent-plans.service.js';

// Bước 39 – kế hoạch nhiều bước của Trợ lý AI (bảng agent_action_steps), xác nhận một lần qua AgentActionsService.
@Module({
  imports: [AgentActionsModule, EventsModule, AnnouncementsModule, TasksModule, PostsModule, SettingsModule, TimetableModule, SocialModule],
  providers: [AgentPlansService, AgentPlansAgentTools],
  exports: [AgentPlansService, AgentPlansAgentTools],
})
export class AgentPlansModule {}
