import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import type { AuthUser } from '../../common/types/auth-user.js';
import { SocialAccountsService } from './social-accounts.service.js';
import { SocialCardsService } from './social-cards.service.js';
import { SocialPostsService } from './social-posts.service.js';

// Mạng xã hội (bước 54). Quyền kiểm trong service TRƯỚC khi đọc body/query (body nhận thô, service tự kiểm bằng zod sau quyền).
@Controller('social')
export class SocialController {
  constructor(
    private readonly accounts: SocialAccountsService,
    private readonly cards: SocialCardsService,
    private readonly posts: SocialPostsService,
  ) {}

  // ── Tài khoản (Quản trị kết nối) ──

  @Get('accounts')
  list(@CurrentUser() user: AuthUser) {
    return this.accounts.list(user);
  }

  @Put('accounts/facebook')
  connect(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    return this.accounts.connectFacebook(user, body, req.ip);
  }

  @Post('accounts/facebook/check')
  @HttpCode(200)
  check(@CurrentUser() user: AuthUser, @Req() req: Request) {
    return this.accounts.checkNow(user, req.ip);
  }

  @Delete('accounts/facebook')
  @HttpCode(204)
  async disconnect(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    await this.accounts.disconnectFacebook(user, body, req.ip);
  }

  // ── Ảnh thẻ ──

  @Post('cards')
  createCard(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    return this.cards.create(user, body, req.ip);
  }

  // ── Bài mạng xã hội ──

  // Trang soạn: nguồn, ảnh của bài nguồn, các lần đã chia sẻ (đặt trước 'posts/:id').
  @Get('sources')
  source(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.posts.sourcePreview(user, query);
  }

  @Get('posts')
  listPosts(@CurrentUser() user: AuthUser, @Query() query: unknown) {
    return this.posts.list(user, query);
  }

  @Post('posts')
  createPost(@CurrentUser() user: AuthUser, @Body() body: unknown, @Req() req: Request) {
    return this.posts.create(user, body, req.ip);
  }

  @Get('posts/:id')
  getPost(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.posts.get(user, id);
  }

  @Patch('posts/:id')
  updatePost(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    return this.posts.update(user, id, body, req.ip);
  }

  @Post('posts/:id/schedule')
  @HttpCode(200)
  schedule(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    return this.posts.schedule(user, id, body, req.ip);
  }

  @Post('posts/:id/cancel')
  @HttpCode(200)
  cancel(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    return this.posts.cancel(user, id, body, req.ip);
  }

  @Delete('posts/:id/targets/facebook')
  removeFacebook(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.posts.removeFacebook(user, id, req.ip);
  }

  @Post('posts/:id/targets/zalo/done')
  @HttpCode(200)
  zaloDone(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() body: unknown, @Req() req: Request) {
    return this.posts.zaloDone(user, id, body, req.ip);
  }

  @Post('posts/:id/targets/zalo/skip')
  @HttpCode(200)
  zaloSkip(@CurrentUser() user: AuthUser, @Param('id') id: string, @Req() req: Request) {
    return this.posts.zaloSkip(user, id, req.ip);
  }
}
