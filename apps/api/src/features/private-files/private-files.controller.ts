import { Body, Controller, HttpCode, NotFoundException, Param, Post, Put, Query, Req, Res, Get } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { presignPrivateSchema, type PresignPrivateInput } from './dto/private-files.dto.js';
import { PrivateFilesService } from './private-files.service.js';

// Bước 37 – tải tệp nghiệp vụ lên kho riêng tư. Đọc tệp không có ở đây: feature sở hữu (tasks, announcements) cấp URL
// sau khi kiểm tra người xem.
@Controller('private-files')
export class PrivateFilesController {
  constructor(private readonly files: PrivateFilesService) {}

  @Post('presign')
  presign(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(presignPrivateSchema)) body: PresignPrivateInput) {
    return this.files.presign(user, body);
  }

  @Post(':id/complete')
  @HttpCode(200)
  complete(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.files.complete(user, id);
  }

  // ── Chỉ có khi kho riêng tư là thư mục local (dev, e2e); với R2 trình duyệt dùng URL ký sẵn của bucket ──

  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Put('local-upload/:id')
  @HttpCode(204)
  async localUpload(
    @Param('id') id: string,
    @Query('token') token: string | undefined,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.files.receiveLocalUpload(id, token ?? '', req, res);
  }

  @Public()
  @Get('files/:id')
  async file(@Param('id') id: string, @Query('token') token: string | undefined, @Res() res: Response): Promise<void> {
    const file = await this.files.resolveLocalFile(id, token ?? '');
    res.set({
      'Content-Type': file.mime,
      'Content-Disposition': file.disposition,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return new Promise((done, fail) => {
      res.sendFile(file.name, { root: file.root, dotfiles: 'deny', cacheControl: false, lastModified: false }, (err) => {
        if (err) fail(new NotFoundException('Không tìm thấy tệp'));
        else done();
      });
    });
  }
}
