import { Module } from '@nestjs/common';
import { EmailNotifyModule } from '../email-notify/email-notify.module.js';
import { BackupModule } from '../backup/backup.module.js';
import { AgentActionsModule } from '../agent-actions/agent-actions.module.js';
import { MediaModule } from '../media/media.module.js';
import { MonitoringModule } from '../monitoring/monitoring.module.js';
import { PostsModule } from '../posts/posts.module.js';
import { PrivateFilesModule } from '../private-files/private-files.module.js';
import { QuizzesModule } from '../quizzes/quizzes.module.js';
import { AnnouncementsModule } from '../announcements/announcements.module.js';
import { RetentionModule } from '../retention/retention.module.js';
import { ScoresModule } from '../scores/scores.module.js';
import { RolloverModule } from '../rollover/rollover.module.js';
import { SocialModule } from '../social/social.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { DailyReportProcessor } from './daily-report.processor.js';
import { DeadlineReminderProcessor } from './deadline-reminder.processor.js';
import { PublishPostProcessor } from './publish-post.processor.js';
import { SchedulerService } from './scheduler.service.js';

// Bộ lập lịch (A05, A06, A09) dùng Redis + BullMQ:
// - publish-post.processor.ts       đăng bài hẹn giờ khi đến publish_at (retry 3 lần) và quét bù mỗi phút;
//                                   bước 37: cùng lượt quét mỗi phút báo học sinh bài trắc nghiệm vừa tới giờ mở và
//                                   ghi nhận thông báo hẹn giờ đã tới giờ gửi (quét bù cả khi khởi động), báo học sinh
//                                   điểm đã công bố bị sửa sau 10 phút không còn sửa
// - deadline-reminder.processor.ts  đánh dấu OVERDUE và nhắc hạn trước X giờ, không nhắc trùng
// - daily-report.processor.ts       báo cáo hằng ngày cho ADMIN/BGH
// - hàng đợi media-cleanup          mỗi 15 phút xoá bản ghi media chờ quá 1 giờ chưa hoàn tất và object mồ côi (F13);
//                                   bước 37: cả tệp riêng tư (bài nộp, tệp thông báo) chưa gắn vào đâu quá 1 ngày
// - hàng đợi agent-action           mỗi phút chuyển hành động agent chờ xác nhận quá 10 phút sang EXPIRED (A08)
// - hàng đợi monitoring (bước 26)  kiểm tra sức khoẻ mỗi phút, đo dung lượng kho mỗi giờ, dọn dữ liệu giám sát mỗi ngày
// Mọi job thất bại hẳn được ghi vào system_errors (thất bại liên tiếp thì cảnh báo ADMIN).
// Kết quả ghi vào notifications (bot Telegram gửi cho người đã liên kết) và audit_logs (channel = scheduler).
// - hàng đợi monitoring, job backup (bước 32)  sao lưu CSDL mỗi đêm theo backup.time (BACKUP_ENABLED)
// - hàng đợi monitoring, job graduate-lock (bước 35)  khoá tài khoản học sinh ra trường quá N ngày, 03:30 mỗi ngày
// - hàng đợi monitoring, job retention (bước 37)  dọn dữ liệu cũ theo retention.*, 02:45 mỗi đêm
@Module({
  imports: [PostsModule, PrivateFilesModule, QuizzesModule, AnnouncementsModule, SettingsModule, AgentActionsModule, MediaModule, MonitoringModule, BackupModule, RolloverModule, RetentionModule, ScoresModule, EmailNotifyModule, SocialModule],
  providers: [
    PublishPostProcessor,
    DeadlineReminderProcessor,
    DailyReportProcessor,
    SchedulerService,
  ],
  exports: [PublishPostProcessor, DeadlineReminderProcessor, DailyReportProcessor, SchedulerService],
})
export class SchedulerModule {}
