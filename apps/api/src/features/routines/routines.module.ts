import { Module } from '@nestjs/common';
import { AgentActionsModule } from '../agent-actions/agent-actions.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { RoutinesAgentTools } from './routines.agent-tools.js';
import { RoutinesController } from './routines.controller.js';
import { RoutinesService } from './routines.service.js';

// Bước 38: tác vụ định kỳ (bảng agent_routines). Không phụ thuộc AgentService (AgentModule import module này để lấy tool);
// phần chạy tác vụ bằng Trợ lý AI nằm ở features/proactive.
@Module({
  imports: [AgentActionsModule, SettingsModule],
  controllers: [RoutinesController],
  providers: [RoutinesService, RoutinesAgentTools],
  exports: [RoutinesService, RoutinesAgentTools],
})
export class RoutinesModule {}
