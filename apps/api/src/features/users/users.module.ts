import { Module } from '@nestjs/common';
import { ActivationModule } from '../activation/activation.module.js';
import { RosterModule } from '../roster/roster.module.js';
import { UserSessionsService } from './user-sessions.service.js';
import { UsersAdminService } from './users-admin.service.js';
import { UsersController } from './users.controller.js';
import { UsersService } from './users.service.js';

@Module({
  // Bước 48: tạo giáo viên/bổ sung hồ sơ đi qua đường tạo tài khoản dùng chung của RosterService.
  imports: [ActivationModule, RosterModule],
  controllers: [UsersController],
  providers: [UsersService, UsersAdminService, UserSessionsService],
  exports: [UsersService],
})
export class UsersModule {}
