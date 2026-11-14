import { Module } from '@nestjs/common';
import { PrivateFilesModule } from '../private-files/private-files.module.js';
import { AnnouncementsController } from './announcements.controller.js';
import { AnnouncementsService } from './announcements.service.js';

// Thông báo theo đối tượng (bước 20). Không có tool AI Agent: học sinh không dùng Agent, nhân sự gửi qua giao diện web.
// Bước 37: tệp/ảnh ở kho riêng tư (PrivateFilesModule); bộ lập lịch gọi activateDue cho thông báo hẹn giờ.
@Module({
  imports: [PrivateFilesModule],
  controllers: [AnnouncementsController],
  providers: [AnnouncementsService],
  exports: [AnnouncementsService],
})
export class AnnouncementsModule {}
