import { Module } from '@nestjs/common';
import { PrivateFilesModule } from '../private-files/private-files.module.js';
import { TasksAgentTools } from './tasks.agent-tools.js';
import { TasksController } from './tasks.controller.js';
import { TasksService } from './tasks.service.js';

@Module({
  imports: [PrivateFilesModule],
  controllers: [TasksController],
  providers: [TasksService, TasksAgentTools],
  exports: [TasksService, TasksAgentTools],
})
export class TasksModule {}
