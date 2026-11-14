import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module.js';
import { EventsModule } from '../events/events.module.js';
import { PublicSiteModule } from '../public-site/public-site.module.js';
import { PublicAssistantController } from './public-assistant.controller.js';
import { PublicAssistantService } from './public-assistant.service.js';

// Bước 41 – ô "Hỏi nhà trường" trên website công khai (chỉ đọc dữ liệu công khai).
@Module({
  imports: [AgentModule, EventsModule, PublicSiteModule],
  controllers: [PublicAssistantController],
  providers: [PublicAssistantService],
})
export class PublicAssistantModule {}
