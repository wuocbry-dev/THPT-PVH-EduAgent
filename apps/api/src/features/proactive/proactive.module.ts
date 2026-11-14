import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module.js';
import { AnnouncementsModule } from '../announcements/announcements.module.js';
import { BackupModule } from '../backup/backup.module.js';
import { EventsModule } from '../events/events.module.js';
import { MonitoringModule } from '../monitoring/monitoring.module.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import { RoutinesModule } from '../routines/routines.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { TasksModule } from '../tasks/tasks.module.js';
import { TelegramModule } from '../telegram/telegram.module.js';
import { TimetableModule } from '../timetable/timetable.module.js';
import { UsersModule } from '../users/users.module.js';
import { AgentOpsService } from './agent-ops.service.js';
import { BriefService } from './brief.service.js';
import { OpsAgentTools } from './ops-tools.js';
import { ProactiveJobsService } from './proactive-jobs.service.js';
import { ProactiveController } from './proactive.controller.js';
import { RoutineRunnerService } from './routine-runner.service.js';
import { TaskDigestService } from './task-digest.service.js';

// Bước 38 – agent chủ động:
// - brief.service.ts           bản tin sáng theo vai trò (dữ liệu có cấu trúc → Claude viết lại; lỗi/tắt → gạch đầu dòng)
// - agent-ops.service.ts       chẩn đoán cảnh báo vừa mở cho ADMIN (tool chỉ đọc ở ops-tools.ts, không tự sửa gì)
// - routine-runner.service.ts  chạy tác vụ định kỳ của nhân sự (tool chỉ đọc, quyền của chủ tại lúc chạy)
// - task-digest.service.ts     bước 39: bản tin việc hằng tuần cho người giao việc, nút Nhắc (lời nhắc do Claude viết)
// - proactive-jobs.service.ts  worker hàng đợi `agent` + đối chiếu lịch
// Thư mục này bị quét nguồn trong security.e2e-spec.ts: không đọc bảng điểm, rèn luyện, tổng kết (phần hạn nhập điểm của
// bản tin đến từ module điểm qua BriefSourcesService).
@Module({
  imports: [
    AgentModule,
    MonitoringModule,
    RoutinesModule,
    UsersModule,
    NotificationsModule,
    SettingsModule,
    TimetableModule,
    AnnouncementsModule,
    EventsModule,
    BackupModule,
    TasksModule,
    TelegramModule,
  ],
  controllers: [ProactiveController],
  providers: [BriefService, AgentOpsService, OpsAgentTools, RoutineRunnerService, ProactiveJobsService, TaskDigestService],
  exports: [BriefService, AgentOpsService, RoutineRunnerService, TaskDigestService],
})
export class ProactiveModule {}
