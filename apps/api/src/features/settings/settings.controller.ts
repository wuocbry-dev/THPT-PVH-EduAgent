import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  siteMediaPresignSchema,
  updateSettingsSchema,
  type SiteMediaPresignInput,
  type UpdateSettingsInput,
} from './dto/settings.dto.js';
import { SettingsService } from './settings.service.js';
import { SiteMediaService } from './site-media.service.js';

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly settings: SettingsService,
    private readonly siteMedia: SiteMediaService,
  ) {}

  @Get()
  list(@CurrentUser() user: AuthUser) {
    return this.settings.list(user);
  }

  @Patch()
  update(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(updateSettingsSchema))
    body: UpdateSettingsInput,
    @Req() req: Request,
  ) {
    return this.settings.update(user, body, req.ip);
  }

  // ── Bước 49: ảnh/video tải từ máy lên cho banner trang chủ ──

  @Get('media')
  listMedia(@CurrentUser() user: AuthUser) {
    return this.siteMedia.list(user);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('media/presign')
  presignMedia(
    @CurrentUser() user: AuthUser,
    @Body(new ZodValidationPipe(siteMediaPresignSchema)) body: SiteMediaPresignInput,
    @Req() req: Request,
  ) {
    return this.siteMedia.presign(user, body, req.ip);
  }

  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('media/:id/complete')
  @HttpCode(200)
  completeMedia(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.siteMedia.complete(user, id, req.ip);
  }

  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Delete('media/:id')
  @HttpCode(204)
  async removeMedia(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request): Promise<void> {
    await this.siteMedia.remove(user, id, req.ip);
  }
}
