import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Patch, Post, Query, Req, Res } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import {
  approveSchema,
  candidatesQuerySchema,
  previewSchema,
  rejectSchema,
  sourceSchema,
  type ApproveInput,
  type CandidatesQuery,
  type PreviewInput,
  type RejectInput,
  type SourceInput,
} from './dto/library-scout.dto.js';
import { LibraryCandidatesService } from './library-candidates.service.js';
import { LibraryScoutService } from './library-scout.service.js';
import { LibrarySourcesService } from './library-sources.service.js';

// Bước 44 – trợ lý tìm tài liệu: nguồn được phép, hàng chờ "Đề xuất từ trợ lý" (library:manage), chạy ngay (setting:manage).
// Quyền kiểm trong service, trước khi đọc bản ghi.
@Controller('library')
export class LibraryScoutController {
  constructor(
    private readonly sources: LibrarySourcesService,
    private readonly candidates: LibraryCandidatesService,
    private readonly scout: LibraryScoutService,
  ) {}

  @Get('sources')
  listSources(@CurrentUser() user: AuthUser) {
    return this.sources.list(user);
  }

  @Post('sources')
  createSource(@CurrentUser() user: AuthUser, @Body(new ZodValidationPipe(sourceSchema)) body: SourceInput, @Req() req: Request) {
    return this.sources.save(user, null, body, req.ip);
  }

  @Patch('sources/:id')
  updateSource(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(sourceSchema)) body: SourceInput, @Req() req: Request) {
    return this.sources.save(user, id, body, req.ip);
  }

  @Delete('sources/:id')
  @HttpCode(204)
  async removeSource(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    await this.sources.remove(user, id, req.ip);
  }

  @Get('candidates')
  list(@CurrentUser() user: AuthUser, @Query(new ZodValidationPipe(candidatesQuerySchema)) query: CandidatesQuery) {
    return this.candidates.list(user, query);
  }

  @Get('candidates/:id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.candidates.get(user, id);
  }

  // URL ký sẵn 5 phút (tệp, ảnh bìa dự kiến, đáp án) – không ghi vào log.
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('candidates/:id/preview')
  @HttpCode(200)
  preview(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(previewSchema)) body: PreviewInput) {
    return this.candidates.preview(user, id, body);
  }

  @Post('candidates/:id/approve')
  @HttpCode(200)
  approve(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(approveSchema)) body: ApproveInput, @Req() req: Request) {
    return this.candidates.approve(user, id, body, req.ip);
  }

  @Post('candidates/:id/reject')
  @HttpCode(200)
  reject(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body(new ZodValidationPipe(rejectSchema)) body: RejectInput, @Req() req: Request) {
    return this.candidates.reject(user, id, body, req.ip);
  }

  @Throttle({ default: { limit: 3, ttl: 60000 } })
  @Post('scout/run')
  @HttpCode(200)
  run(@CurrentUser() user: AuthUser) {
    return this.scout.runNow(user);
  }

  // Driver local: tệp xem trước của đề xuất (token HMAC `get` hết hạn 5 phút, cấp sau khi kiểm library:manage).
  @Public()
  @Get('candidate-files/:id')
  async file(@Param('id') id: string, @Query('token') token: string | undefined, @Res() res: Response): Promise<void> {
    const file = await this.candidates.resolveLocalFile(id, token ?? '');
    res.set({
      'Content-Type': file.mime,
      'Content-Disposition': file.disposition,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return new Promise((done, fail) => {
      res.sendFile(file.name, { root: file.root, dotfiles: 'deny', cacheControl: false, lastModified: false }, (err) => {
        if (err) fail(new NotFoundException('Không tìm thấy file'));
        else done();
      });
    });
  }
}
