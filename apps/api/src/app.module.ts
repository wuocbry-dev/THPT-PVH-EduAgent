import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_FILTER } from '@nestjs/core';
import { AllExceptionsFilter } from './common/filters/all-exceptions.filter.js';
import { validateEnv } from './config/env.validation.js';
import { AcademicModule } from './features/academic/academic.module.js';
import { AgentActionsModule } from './features/agent-actions/agent-actions.module.js';
import { AgentModule } from './features/agent/agent.module.js';
import { AuditLogModule } from './features/audit-log/audit-log.module.js';
import { AuthModule } from './features/auth/auth.module.js';
import { CategoriesModule } from './features/categories/categories.module.js';
import { EventsModule } from './features/events/events.module.js';
import { ContactsModule } from './features/contacts/contacts.module.js';
import { MediaModule } from './features/media/media.module.js';
import { MonitoringModule } from './features/monitoring/monitoring.module.js';
import { PostsModule } from './features/posts/posts.module.js';
import { PublicSiteModule } from './features/public-site/public-site.module.js';
import { RosterModule } from './features/roster/roster.module.js';
import { ScoresModule } from './features/scores/scores.module.js';
import { TermResultsModule } from './features/term-results/term-results.module.js';
import { ReportCardsModule } from './features/report-cards/report-cards.module.js';
import { SocialModule } from './features/social/social.module.js';
import { SocialRuntimeModule } from './features/social/social-runtime.module.js';
import { RolloverModule } from './features/rollover/rollover.module.js';
import { AnnouncementsModule } from './features/announcements/announcements.module.js';
import { LibraryModule } from './features/library/library.module.js';
import { LibraryScoutModule } from './features/library-scout/library-scout.module.js';
import { QuizzesModule } from './features/quizzes/quizzes.module.js';
import { RolesModule } from './features/roles/roles.module.js';
import { SettingsModule } from './features/settings/settings.module.js';
import { SchedulerModule } from './features/scheduler/scheduler.module.js';
import { SystemModule } from './features/system/system.module.js';
import { TasksModule } from './features/tasks/tasks.module.js';
import { PrivateFilesModule } from './features/private-files/private-files.module.js';
import { TimetableModule } from './features/timetable/timetable.module.js';
import { StudyModule } from './features/study/study.module.js';
import { EmailNotifyModule } from './features/email-notify/email-notify.module.js';
import { PublicAssistantModule } from './features/public-assistant/public-assistant.module.js';
import { TeachingModule } from './features/teaching/teaching.module.js';
import { TelegramModule } from './features/telegram/telegram.module.js';
import { UsersModule } from './features/users/users.module.js';
import { DatabaseModule } from './infrastructure/database/database.module.js';
import { BriefSourcesModule } from './features/brief-sources/brief-sources.module.js';
import { ProactiveModule } from './features/proactive/proactive.module.js';
import { RoutinesModule } from './features/routines/routines.module.js';
import { NotificationsModule } from './features/notifications/notifications.module.js';
import { QueueModule } from './infrastructure/queue/queue.module.js';
import { StorageModule } from './infrastructure/storage/storage.module.js';
import { MailModule } from './infrastructure/mail/mail.module.js';
import { RateLimitModule } from './infrastructure/rate-limit/rate-limit.module.js';
import { RevalidateModule } from './infrastructure/revalidate/revalidate.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validateEnv }),
    DatabaseModule,
    RevalidateModule,
    StorageModule,
    MailModule,
    QueueModule,
    NotificationsModule,
    AuditLogModule,
    AuthModule,
    // Sau AuthModule để JwtAuthGuard chạy trước và hạn mức tính theo tài khoản đã đăng nhập.
    RateLimitModule,
    UsersModule,
    RolesModule,
    AcademicModule,
    RosterModule,
    TeachingModule,
    TimetableModule,
    StudyModule,
    EmailNotifyModule,
    PublicAssistantModule,
    ScoresModule,
    TermResultsModule,
    ReportCardsModule,
    SocialModule,
    SocialRuntimeModule,
    RolloverModule,
    AnnouncementsModule,
    LibraryModule,
    LibraryScoutModule,
    QuizzesModule,
    PostsModule,
    CategoriesModule,
    MediaModule,
    PublicSiteModule,
    ContactsModule,
    EventsModule,
    SettingsModule,
    PrivateFilesModule,
    TasksModule,
    SystemModule,
    AgentActionsModule,
    AgentModule,
    TelegramModule,
    SchedulerModule,
    // Bước 26: cung cấp ERROR_SINK cho AllExceptionsFilter (nhật ký lỗi 5xx).
    MonitoringModule,
    // Bước 38: agent chủ động (bản tin sáng, chẩn đoán cảnh báo, tác vụ định kỳ).
    BriefSourcesModule,
    RoutinesModule,
    ProactiveModule,
  ],
  providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
})
export class AppModule {}
