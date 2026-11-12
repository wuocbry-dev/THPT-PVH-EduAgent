import { Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { BackupService } from './backup.service.js';
import { downloadBackupSchema, type DownloadBackupInput } from './dto/backup.dto.js';

// Sao lưu CSDL (bước 32). Xem: system:read; sao lưu ngay, tải về: setting:manage (kiểm tra trong service).
// Không có endpoint khôi phục (làm tay theo docs/09-sao-luu-khoi-phuc.md) và không có tool AI Agent.
@Controller('backups')
export class BackupController {
  constructor(private readonly backups: BackupService) {}

  @Get()
  overview(@CurrentUser() user: AuthUser) {
    return this.backups.overview(user);
  }

  @Post()
  create(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.backups.triggerNow(user, req.ip);
  }

  @Post(':id/download')
  @HttpCode(200)
  download(
    @CurrentUser() user: AuthUser,
    @Param('id') id: string,
    @Body(new ZodValidationPipe(downloadBackupSchema)) body: DownloadBackupInput,
    @Req() req: Request,
  ) {
    return this.backups.download(user, id, body.password, req.ip);
  }

  // Driver local (dev): tải tệp bằng token HMAC 5 phút do POST /backups/:id/download cấp. R2 dùng URL ký sẵn của R2.
  @Public()
  @Get('files/:id')
  async file(@Param('id') id: string, @Query('token') token: string | undefined, @Res() res: Response): Promise<void> {
    const file = await this.backups.resolveLocalFile(id, token ?? '');
    res.set({
      'Content-Type': 'application/octet-stream',
      'Content-Disposition': `attachment; filename="${file.name}"`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    return new Promise((done, fail) => {
      res.sendFile(file.name, { root: file.root, dotfiles: 'deny', cacheControl: false, lastModified: false }, (err) => {
        if (err) fail(new NotFoundException('Không tìm thấy tệp'));
        else done();
      });
    });
  }
}
