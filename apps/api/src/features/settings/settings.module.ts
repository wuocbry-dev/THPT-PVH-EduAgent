import { Module } from '@nestjs/common';
import { MediaModule } from '../media/media.module.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';
import { SiteMediaService } from './site-media.service.js';

@Module({
  imports: [MediaModule],
  controllers: [SettingsController],
  providers: [SettingsService, SiteMediaService],
  exports: [SettingsService],
})
export class SettingsModule {}
