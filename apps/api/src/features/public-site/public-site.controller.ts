import {
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import type { Request, Response } from 'express';
import { contentDisposition } from '../../infrastructure/storage/private-storage.service.js';
import { Public } from '../../common/decorators/public.decorator.js';
import { ZodValidationPipe } from '../../common/pipes/zod-validation.pipe.js';
import {
  listPublicPostsQuerySchema,
  type ListPublicPostsQuery,
} from './dto/public.dto.js';
import { PublicSiteService } from './public-site.service.js';

// API cho website công khai: không cần đăng nhập, chỉ đọc dữ liệu đã công bố.
@Public()
@Controller('public')
export class PublicSiteController {
  constructor(private readonly site: PublicSiteService) {}

  @Get('posts')
  listPosts(
    @Query(new ZodValidationPipe(listPublicPostsQuerySchema))
    query: ListPublicPostsQuery,
  ) {
    return this.site.listPosts(query);
  }

  @Get('posts/:slug')
  getPost(@Param('slug') slug: string) {
    return this.site.getPost(slug);
  }

  // Bước 30: tải tệp đính kèm của bài đã đăng, luôn dạng tải về (Content-Disposition: attachment), không mở inline.
  // Driver local gửi thẳng file; R2 chuyển hướng tới URL ký sẵn 5 phút (không lưu, không ghi log).
  @Get('posts/:slug/attachments/:mediaId')
  async downloadAttachment(
    @Param('slug') slug: string,
    @Param('mediaId') mediaId: string,
    @Req() req: Request,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.site.attachmentDownload(slug, mediaId, req.ip ?? 'unknown');
    res.set({ 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    if (file.kind === 'redirect') return res.redirect(302, file.url);
    res.set({
      'Content-Type': file.mimeType,
      'Content-Disposition': contentDisposition(true, file.filename),
      'Cross-Origin-Resource-Policy': 'cross-origin',
    });
    return new Promise((done, fail) => {
      res.sendFile(file.key, { root: file.root, dotfiles: 'deny' }, (err) => {
        if (err) fail(new NotFoundException('Không tìm thấy tệp đính kèm'));
        else done();
      });
    });
  }

  // Trình duyệt gọi một lần sau khi mở bài (không tăng khi render trên server vì trang được cache).
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Post('posts/:slug/view')
  @HttpCode(204)
  async recordView(
    @Param('slug') slug: string,
    @Req() req: Request,
  ): Promise<void> {
    await this.site.recordView(slug, req.ip ?? 'unknown');
  }

  @Get('admission')
  admission() {
    return this.site.admission();
  }

  @Get('settings')
  settings() {
    return this.site.settings();
  }

  @Get('gallery')
  gallery() {
    return this.site.gallery();
  }

  // Bước 49: dải số liệu trang chủ (chỉ tổng số).
  @Get('stats')
  stats() {
    return this.site.stats();
  }

  // Bước 57: mục "Khối lớp" – năm hiện hành, 3 khối, chỉ tổng số (không chủ nhiệm, sĩ số lớp, dữ liệu cá nhân).
  @Get('grades')
  grades() {
    return this.site.grades();
  }

  // Bước 49: video trong bài đã đăng (kho của trường + id YouTube), tối đa 8.
  @Get('videos')
  videos() {
    return this.site.videos();
  }
}
