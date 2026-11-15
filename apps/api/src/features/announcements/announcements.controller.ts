import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { AnnouncementsService } from './announcements.service.js';
import {
  createAnnouncementSchema,
  importantPreviewSchema,
  markReadSchema,
  updateAnnouncementSchema,
  type CreateAnnouncementInput,
  type ImportantPreviewInput,
  type MarkReadInput,
  type UpdateAnnouncementInput,
} from './dto/announcements.dto.js';

// Thông báo theo đối tượng và hộp thông báo (bước 20). Quyền và phạm vi kiểm tra trong service.
@Controller('announcements')
export class AnnouncementsController {
  constructor(private readonly announcements: AnnouncementsService) {}

  @Get('inbox')
  inbox(@CurrentUser() user: AuthUser) {
    return this.announcements.inbox(user);
  }

  @Get('unread-count')
  async unreadCount(@CurrentUser() user: AuthUser) {
    return { unread: await this.announcements.unreadCount(user) };
  }

  @Post('inbox/read')
  @HttpCode(200)
  markRead(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(markReadSchema)) body: MarkReadInput) {
    return this.announcements.markRead(user, body);
  }

  @Get('targets')
  targets(@CurrentUser() user: AuthUser) {
    return this.announcements.targets(user);
  }

  @Post('important-preview')
  @HttpCode(200)
  importantPreview(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(importantPreviewSchema)) body: ImportantPreviewInput) {
    return this.announcements.importantPreview(user, body);
  }

  @Get('sent')
  sent(@CurrentUser() user: AuthUser) {
    return this.announcements.sent(user);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(createAnnouncementSchema)) body: CreateAnnouncementInput, @Req() req: Request) {
    return this.announcements.create(user, body, req.ip);
  }

  // Bước 37: sửa (có lịch sử), huỷ hẹn giờ, xem lịch sử sửa, mở tệp/ảnh ở kho riêng tư.
  @Patch(':id')
  update(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(updateAnnouncementSchema)) body: UpdateAnnouncementInput,
    @Req() req: Request,
  ) {
    return this.announcements.update(user, id, body, req.ip);
  }

  @Post(':id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.announcements.cancel(user, id, req.ip);
  }

  @Get(':id/revisions')
  revisions(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.announcements.revisions(user, id);
  }

  @Post(':id/files/:fileId/access')
  @HttpCode(200)
  fileAccess(@CurrentUser() user: AuthUser, @Param('id') id: string, @Param('fileId') fileId: string) {
    return this.announcements.fileUrl(user, id, fileId);
  }

  @Delete(':id')
  @HttpCode(204)
  remove(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.announcements.remove(user, id, req.ip);
  }
}
