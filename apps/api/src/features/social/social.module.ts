import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../config/env.validation.js';
import { MediaModule } from '../media/media.module.js';
import { AgentActionsModule } from '../agent-actions/agent-actions.module.js';
import { SettingsModule } from '../settings/settings.module.js';
import { FacebookGraphChannel } from './channels/facebook-graph.channel.js';
import { MemorySocialChannel } from './channels/memory.channel.js';
import { SOCIAL_CHANNEL } from './channels/social-channel.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialCardsService } from './social-cards.service.js';
import { SocialOccasionsService } from './social-occasions.service.js';
import { SocialPostsService } from './social-posts.service.js';
import { SocialAgentTools, SocialConfirmAgentTools } from './social.agent-tools.js';
import { SocialController } from './social.controller.js';

// Mạng xã hội (bước 54) – PHẦN LÕI: kết nối Fanpage, ảnh thẻ, soạn/hẹn/huỷ bài, tool AI. Không import giám sát, Telegram hay
// Trợ lý AI (AgentModule import module này cho tool → tránh vòng phụ thuộc); hàng đợi đăng, cảnh báo, Telegram, "Viết giúp
// bằng AI" ở SocialRuntimeModule. Driver kênh chọn bằng SOCIAL_DRIVER (live: Graph API; memory: e2e). Không import điểm.
@Module({
  imports: [SettingsModule, MediaModule, AgentActionsModule],
  controllers: [SocialController],
  providers: [
    {
      provide: SOCIAL_CHANNEL,
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => (config.get('SOCIAL_DRIVER', { infer: true }) === 'memory' ? new MemorySocialChannel() : new FacebookGraphChannel()),
    },
    SocialAccountsService,
    SocialCardsService,
    SocialOccasionsService,
    SocialPostsService,
    SocialAgentTools,
    SocialConfirmAgentTools,
  ],
  exports: [SocialAccountsService, SocialCardsService, SocialOccasionsService, SocialPostsService, SocialAgentTools, SocialConfirmAgentTools, SOCIAL_CHANNEL],
})
export class SocialModule {}
