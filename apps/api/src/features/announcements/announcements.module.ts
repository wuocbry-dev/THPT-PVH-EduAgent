import { Module } from '@nestjs/common';
import { PrivateFilesModule } from '../private-files/private-files.module.js';
import { AnnouncementsAgentTools } from './announcements.agent-tools.js';
import { AnnouncementsController } from './announcements.controller.js';
import { AnnouncementsService } from './announcements.service.js';

// Thông báo theo đối tượng (bước 20). Bước 39: Trợ lý AI chỉ có tool đọc `find_audience`; gửi thông báo qua kế hoạch xác nhận.
// Bước 37: tệp/ảnh ở kho riêng tư (PrivateFilesModule); bộ lập lịch gọi activateDue cho thông báo hẹn giờ.
@Module({
  imports: [PrivateFilesModule],
  controllers: [AnnouncementsController],
  providers: [AnnouncementsService, AnnouncementsAgentTools],
  exports: [AnnouncementsService, AnnouncementsAgentTools],
})
export class AnnouncementsModule {}
