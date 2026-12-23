import { Module } from '@nestjs/common';
import { AgentModule } from '../agent/agent.module.js';
import { EventsModule } from '../events/events.module.js';
import { MediaModule } from '../media/media.module.js';
import { MonitoringModule } from '../monitoring/monitoring.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { TelegramModule } from '../telegram/telegram.module.js';
import { SocialOccasionDraftsService } from './social-occasion-drafts.service.js';
import { SocialPublisherService } from './social-publisher.service.js';
import { SocialRuntimeController } from './social-runtime.controller.js';
import { SocialWriterService } from './social-writer.service.js';
import { SocialModule } from './social.module.js';

// Mạng xã hội (bước 54) – PHẦN CHẠY: hàng đợi `social` (đăng đúng giờ, quét bù, nhắc Zalo), nối cảnh báo mã Fanpage với
// trung tâm giám sát, huỷ bài khi bài web bị gỡ, "Viết giúp bằng AI"; bước 55: nháp theo dịp (chuẩn bị bài, job nhắc
// trước 7/1 ngày, mục bản tin sáng). Không module nào import module này (tránh vòng).
@Module({
  imports: [SocialModule, SettingsModule, EventsModule, MonitoringModule, TelegramModule, AgentModule, PostsModule, MediaModule],
  controllers: [SocialRuntimeController],
  providers: [SocialPublisherService, SocialWriterService, SocialOccasionDraftsService],
  exports: [SocialPublisherService, SocialOccasionDraftsService],
})
export class SocialRuntimeModule {}
